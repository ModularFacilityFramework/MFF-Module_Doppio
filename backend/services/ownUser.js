// A user's Doppio runs programs as their own account, so only they may start,
// open or stop it: not another module calling on their behalf, and not one of
// core's background calls.
const OWN_USER_MESSAGE = 'Only you, in the Doppio module itself, can start, open or stop your Doppio';

const actsForUser = req => !!(req.delegatedFrom || (req.user && req.user.backgroundBy));

module.exports = { OWN_USER_MESSAGE, actsForUser };
