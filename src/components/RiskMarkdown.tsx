import { MarkdownText } from './MarkdownText';
import './RiskMarkdown.css';

// 仅高亮模型显式给出的风险等级。保留原文和表格，避免把「降低风险」识别成低风险。
const label =
  /(🔴(?:\s*高(?:危|风险))?|🟡(?:\s*中(?:危|风险|等风险))?|🟢(?:\s*低(?:危|风险))?|(?<!降|提|减|增|不|非)(?:高|中|低)(?:风险|危|等风险)|[红黄绿](?:灯|色(?:风险|预警))|(?<=【)[红黄绿]色?(?=】)|^[红黄绿]色?$)/gu;
function highlight(text: string) {
  return text.split(label).map((value, index) => {
    if (index % 2 === 0) return value;
    const level = /^(?:🔴|高|红)/.test(value) ? 'high' : /^(?:🟡|中|黄)/.test(value) ? 'medium' : 'low';
    return (
      <span key={index} className={'risk-label risk-label--' + level}>
        {value}
      </span>
    );
  });
}

export function RiskMarkdown({ text }: { text: string }) {
  return <MarkdownText text={text} renderText={highlight} />;
}
