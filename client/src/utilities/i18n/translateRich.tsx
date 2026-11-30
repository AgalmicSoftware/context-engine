import { Fragment, type ReactNode } from 'react';
import { tr } from './translate';

type TagNames<Message extends string> = Message extends `${string}<${infer Tag}>${infer Rest}`
  ? (Tag extends `/${string}` ? never : Tag) | TagNames<Rest>
  : never;
type PlaceholderNames<Message extends string> = Message extends `${string}{${infer Name}}${infer Rest}`
  ? Name | PlaceholderNames<Rest>
  : never;

type RichParts<Message extends string> = string extends Message
  ? Record<string, ReactNode | ((children: string) => ReactNode)>
  : Record<TagNames<Message>, (children: string) => ReactNode> & Record<PlaceholderNames<Message>, ReactNode>;

const PART_PATTERN = /<(\w+)>([\s\S]*?)<\/\1>|\{(\w+)\}/g;

// A whole sentence that holds markup or components: '<link>Read the guide</link> before {count} people join.'
// Each <tag> is drawn by the function of that name, each {placeholder} is replaced by the node of that name, so
// a translation can move them to where its own word order needs them. Tags do not nest.
export function trRich<Message extends string>(message: Message, parts: RichParts<Message>): ReactNode {
  // i18n-ignore: the sentence is checked where trRich is called
  const text = tr<string>(message);
  const lookup = parts as Record<string, ReactNode | ((children: string) => ReactNode)>;
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(PART_PATTERN)) {
    const [whole, tag, children, placeholder] = match;
    const index = match.index ?? 0;
    if (index > last) nodes.push(text.slice(last, index));
    const part = lookup[tag || placeholder];
    const node = typeof part === 'function' ? part(children ?? '') : part;
    nodes.push(<Fragment key={index}>{node}</Fragment>);
    last = index + whole.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}
