'use strict';
// Import-map entries for rendering AskWorkspace in node tests. The lazily
// loaded CodeMirror editor is stood in for by a textarea with the same
// value/onChange(string)/onRun contract.
const React = require('react');
// The verification-pass hook without its network exchange: the challenge
// token is used as-is and every release asks for a new challenge.
function useAskPassStandIn() {
  const [token, setToken] = React.useState('');
  const [reset, setReset] = React.useState(0);
  const onChallenge = React.useCallback(value => setToken(value), []);
  const release = React.useCallback(() => { setToken(''); setReset(value => value + 1); }, []);
  return { token, reset, onChallenge, release };
}
function SQLEditorStandIn({ value, onChange, disabled }) {
  return React.createElement('textarea', { value, disabled, 'aria-label': 'SQL query', 'data-sql-editor': '', onChange: event => onChange(event.target.value) });
}
module.exports = {
  '@/lib/ask/use-ask-pass': { useAskPass: useAskPassStandIn },
  'next/dynamic': { default: () => SQLEditorStandIn },
  '@/lib/ask/research-catalogue': require('../../lib/ask/research-catalogue'),
  '@/lib/ask/sql-examples': require('../../lib/ask/sql-examples'),
  '@/lib/ask/sql-display': require('../../lib/ask/sql-display'),
  '@/lib/ask/copy-button': require('../../lib/ask/copy-button'),
  '@/components/ask/ZiftMark': { ZiftMark: () => null },
  '@/components/ask/ZiftGallery': { ZiftGallery: () => null },
  '@/components/ask/AskSQLTools': { SQLProblem: () => null, SQLStarters: () => null, SQLTables: () => null, editorPosition: () => null, sqlFeedbackFrom: () => null },
};
