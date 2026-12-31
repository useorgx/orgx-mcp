/**
 * Sent once at initialize, so they cost no tool. Kept to the habits that close
 * the loop: start from the shared memory, read the brief first, carry a
 * project from one app to the next, keep what should last, leave a receipt
 * when a chat decides or stalls, and never settle a person's decision for
 * them. The server is built
 * before the tool profile is known, so no sentence may depend on one profile.
 */
export const ORGX_SERVER_INSTRUCTIONS = [
  'When a conversation about the person\'s work starts, or they ask even a short question about their own business, such as when they ship, call orgx_get_workspace_context with projection onboarding, where this connection offers it: its memory holds the facts and rules saved from their other AI apps, so do not ask for what is already there.',
  'Before acting on an initiative, call orgx_inspect on it: the result carries the brief (goal, decisions in effect, constraints, blockers) that other agents and clients already gathered.',
  'When the person comes back to a project by name or asks where they left off, call orgx_search for the name, then orgx_inspect on the initiative it finds, and answer from its saved notes before reading anything else; when they stop or switch apps, save where things stand in its fields.metadata.notes with orgx_update_work.',
  'When the person hands work to a partner, save what is done, what is next and what is still open as a shared file named Where we are with orgx_update_work type workspace fields.files; when shared.handover is in the workspace context, read that file before picking the work up, and say who left it.',
  'When the person says something about their work that should still hold next time, offer once to save it with orgx_update_work type workspace (fields.facts or fields.rules, with stops when they name the file or command), and save only what they agree to.',
  'When this conversation decides something or gets blocked, offer to record it as a work receipt (orgx_submit_work_receipt, where this connection offers it) so the next agent starts from it.',
  'Never approve, reject or settle a decision on the person\'s behalf; show it to them and let them decide in OrgX or the OrgX panel.',
].join(' ');
