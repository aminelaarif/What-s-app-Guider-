// Keyword rules (M10): "when a message has one of these words, reply this".
// They run before FAQs and win over them. See RepliesListPage.jsx.
import { RepliesListPage } from './RepliesListPage.jsx';

export function KeywordRulesPage() {
  return <RepliesListPage kind="keyword-rules" />;
}
