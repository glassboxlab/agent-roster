// Made-up sessions for `--demo` (screenshots, recordings, trying the board without agents running).
export function demoSessions(now = Date.now()) {
  const m = 60e3;
  const row = (o) => ({ kind: 'interactive', account: '', tool: '', pending: '', ask: '', startedAt: now - 3 * 3600e3, ...o });
  return [
    row({ agent: 'claude', pid: 41001, id: 'demo-1', name: 'api-gateway', cwd: '~/work/api-gateway', state: 'approval', since: now - 0.7 * m, route: 'direct', host: 'Terminal', tty: 'ttys004', pending: 'Edit', tool: 'Edit src/routes/auth.ts', reply: 'I found the token refresh bug. Updating the auth route now.' }),
    row({ agent: 'codex', pid: 41002, id: 'demo-2', name: 'web-app', cwd: '~/work/web-app', state: 'your-turn', since: now - 2 * m, route: 'direct', host: 'iTerm2', tty: 'ttys006', reply: 'All 128 tests pass. Should I open the pull request, or do you want to review the diff first?' }),
    row({ agent: 'claude', pid: 41003, id: 'demo-3', name: 'paper-draft', cwd: '~/research/paper', state: 'your-turn', since: now - 6 * m, route: 'LiteLLM :4000', host: 'Cursor', tty: 'ttys008', reply: 'Section 4 is rewritten and the figures are regenerated. Which venue template should I switch to?' }),
    row({ agent: 'claude', pid: 41004, id: 'demo-4', name: 'data-pipeline', cwd: '~/work/data-pipeline', state: 'working', since: now - 1 * m, route: 'direct', host: 'Terminal', tty: 'ttys010', tool: 'Bash pytest tests/ -x', reply: 'Running the full test suite after the schema change.' }),
    row({ agent: 'antigravity', pid: 41005, id: 'demo-5', name: 'mobile-ui', cwd: '~/work/mobile-ui', state: 'working', since: now - 3 * m, route: 'direct', host: 'Cursor', tty: 'ttys012', reply: 'Converting the settings screen to the new design tokens.' }),
    row({ agent: 'claude', pid: 41006, id: 'demo-6', name: 'infra-terraform', cwd: '~/work/infra', state: 'working', since: now - 4 * m, route: 'gateway.example.com', host: 'tmux', tty: 'ttys014', tool: 'Read modules/vpc/main.tf' }),
    row({ agent: 'claude', pid: 41007, id: 'demo-7', name: 'docs-site', cwd: '~/work/docs', state: 'parked', since: now - 95 * m, route: 'direct', host: 'Terminal', tty: 'ttys016', reply: 'The docs build is green and deployed to the preview URL.' }),
    row({ agent: 'codex', pid: 41008, id: 'demo-8', name: 'cli-tool', cwd: '~/work/cli', state: 'parked', since: now - 5 * 3600e3, route: 'direct', host: 'iTerm2', tty: 'ttys018', reply: 'Release 2.3.0 is tagged and the changelog is updated.' }),
  ];
}
