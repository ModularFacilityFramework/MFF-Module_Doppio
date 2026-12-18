#!/bin/bash
# Installs what Doppio needs outside the module's folder. Run as root, from the
# module's launcher folder:
#
#   sudo bash install-doppio.sh [mff-service-account]
#
# 1. the launcher (/usr/local/libexec/mff-doppio/doppio-launch, protocol 3);
# 2. the sudo rule (/etc/sudoers.d/mff-doppio): the MFF backend's account may run
#    only that launcher, as any account but root (the launcher itself refuses
#    system and administrator accounts);
# 3. Doppio's own settings file ($FOLDER/etc/ccpem-pipeliner-settings.json): jobs
#    go to SLURM by sbatch with the template slurm-submit-template.sh, and the
#    program paths are corrected.
# The Doppio folder is the one already in /etc/mff-doppio/folder. Safe to run
# again: it changes only what differs, and keeps a copy of the settings file.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "Run this as root (sudo)." >&2; exit 1; }

libexec=/usr/local/libexec/mff-doppio
pin=/etc/mff-doppio/folder
[ -r "$pin" ] || { echo "$pin is missing: it names the Doppio folder." >&2; exit 1; }
folder="$(head -n 1 "$pin")"
[ -x "$folder/app/doppio-web" ] || { echo "$folder/app/doppio-web is not there." >&2; exit 1; }

# 1. the launcher
install -d -o root -g root -m 0755 "$libexec"
install -o root -g root -m 0755 "$here/doppio-launch" "$libexec/doppio-launch"

# 2. the sudo rule
account="${1:-}"
if [ -z "$account" ] && [ -r /etc/sudoers.d/mff-slurm ]; then
  account="$(grep -vE '^\s*(#|$|Defaults)' /etc/sudoers.d/mff-slurm | head -n 1 | awk '{print $1}')"
fi
[ -n "$account" ] || { echo "Give the account MFF's backend runs as: sudo bash install-doppio.sh <account>" >&2; exit 1; }
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
sed "s/^mff-service-account /$account /" "$here/sudoers.example" > "$tmp"
visudo -cf "$tmp" >/dev/null
install -o root -g root -m 0440 "$tmp" /etc/sudoers.d/mff-doppio

# 3. Doppio's settings
install -o root -g root -m 0644 "$here/slurm-submit-template.sh" "$folder/etc/mff-slurm-submit-template.sh"
settings="$folder/etc/ccpem-pipeliner-settings.json"
[ -f "$settings" ] || { echo "$settings is missing." >&2; exit 1; }
cp -p "$settings" "$settings.before-mff-slurm"
python3 - "$settings" "$folder" <<'PY'
import json, os, sys

settings_path, folder = sys.argv[1], sys.argv[2]
software = os.path.dirname(folder.rstrip('/'))
with open(settings_path, encoding='utf-8') as handle:
    settings = json.load(handle)

# Jobs go to SLURM, as the person, with sbatch.
settings.update({
    'queue_use': True,
    'queue_name': 'cpu',
    'qsub_command': 'sbatch',
    'qsub_template': os.path.join(folder, 'etc', 'mff-slurm-submit-template.sh'),
    'qsub_extra_count': 2,
    'qsub_extra1': 'Partition',
    'qsub_extra1_default': 'cpu',
    'qsub_extra1_help': 'SLURM partition: cpu (any node), gpu (the GPU nodes) or bulk',
    'qsub_extra2': 'GPUs',
    'qsub_extra2_default': '0',
    'qsub_extra2_help': 'Number of GPUs for each job (0 for none). Use the gpu partition when it is more than 0',
})

# Program folders: a wrong one is replaced, a missing one is added, and one
# that is not on this server is left out.
paths = [p for p in settings.get('additional_program_paths', [])]
paths = [p.replace('/phenix-2.2.1-6174/build/bin', '/phenix-2.2.1-6174/bin') for p in paths]
wanted = [
    os.path.join(software, 'micromamba/envs', env, 'bin') for env in ('cryolo', 'topaz', 'cryodrgn')
] + [
    os.path.join(software, 'phenix/phenix-2.2.1-6174/bin'),
    # RELION's programs, and the env holding the Python side of its scripts.
    os.path.join(software, 'relion-5.0/bin'),
    os.path.join(software, 'micromamba/envs/relion-5.0/bin'),
]
for path in wanted:
    if path not in paths:
        paths.append(path)
settings['additional_program_paths'] = [p for p in paths if os.path.isdir(p)]

# Programs given by full path, where their folder holds other things as well.
for key, relative in (
    ('motioncor2_executable', 'motioncorr_v2.1.4/MotionCor2'),
    ('gctf_executable', 'Gctf/Gctf-v1.18_sm_30_cu8.0_x86_64'),
    ('resmap_executable', 'ResMap/ResMap-1.1.4-linux64'),
):
    full = os.path.join(software, relative)
    if os.path.isfile(full) and os.access(full, os.X_OK):
        settings[key] = full

temporary = settings_path + '.new'
with open(temporary, 'w', encoding='utf-8') as handle:
    json.dump(settings, handle, indent=4)
    handle.write('\n')
os.chmod(temporary, os.stat(settings_path).st_mode & 0o7777)
os.replace(temporary, settings_path)
print('Updated', settings_path)
PY
echo "Done. Launcher, sudo rule and Doppio's SLURM settings are in place."
