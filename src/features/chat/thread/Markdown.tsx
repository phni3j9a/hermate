// D-ChatRich: a reply's Markdown drawn with Text and View only. Headings, paragraphs (16/26), inline code, fenced
// code with a copy button, lists, quotes, tables and rules. Links open only for http(s) and mailto.
import React, { memo, useMemo, useState } from 'react';
import { Linking, ScrollView, Text, View, useWindowDimensions, type TextStyle } from 'react-native';
import { currentAccount } from '../../../storage/account-data';
import { CopyButton } from '../../../components';
import { TABULAR_NUMS, fontStyle, useTheme, type Theme } from '../../../theme';
import { parseMarkdown, type MdBlock, type MdInline } from '../logic/markdown';

export interface TextBase {
  fontSize: number;
  lineHeight: number;
  color: string;
  /** Document variant only: links are fg in light mode and blue in dark mode. */
  linkColor?: string;
}

type BlockBase = TextBase & { quoted?: boolean };
export type MarkdownVariant = 'chat' | 'document';

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

function openLink(url: string) {
  if (!currentAccount().demo && SAFE_LINK.test(url)) void Linking.openURL(url).catch(() => {});
}

function renderInline(nodes: MdInline[], theme: Theme, base: BlockBase): React.ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'text':
        return n.text;
      case 'break':
        return '\n';
      case 'code':
        // A nested Text cannot take padding or a radius; thin spaces keep the chip within the text line.
        return (
          <Text key={i} style={{ ...fontStyle('400', true), fontSize: base.quoted ? 13 : Math.round(base.fontSize * 0.84 * 2) / 2, backgroundColor: base.quoted ? undefined : theme.fill, color: theme.fg }}>
            {base.quoted ? n.text : `\u2009${n.text}\u2009`}
          </Text>
        );
      case 'strong':
        return (
          <Text key={i} style={fontStyle('600')}>
            {renderInline(n.children, theme, base)}
          </Text>
        );
      case 'em':
        return (
          <Text key={i} style={{ fontStyle: 'italic' }}>
            {renderInline(n.children, theme, base)}
          </Text>
        );
      case 'strike':
        return (
          <Text key={i} style={{ textDecorationLine: 'line-through' }}>
            {renderInline(n.children, theme, base)}
          </Text>
        );
      case 'link':
        if (!SAFE_LINK.test(n.url)) return <Text key={i}>{renderInline(n.children, theme, base)}</Text>;
        return (
          <Text key={i} accessibilityRole="link" onPress={() => openLink(n.url)}
            style={{ color: base.linkColor ?? theme.blue, textDecorationLine: 'underline' }}>
            {renderInline(n.children, theme, base)}
          </Text>
        );
    }
  });
}

function plain(nodes: MdInline[]): string {
  return nodes.map((n) => ('text' in n ? n.text : 'children' in n ? plain(n.children) : '\n')).join('');
}

function CodeBlock({ lang, text, onSurface, paper }: { lang: string; text: string; onSurface: boolean; paper: boolean }) {
  const { theme } = useTheme();
  const body = text.replace(/\n+$/, '');
  return (
    <View style={{ borderRadius: paper ? 18 : 16, overflow: 'hidden',
      backgroundColor: paper ? theme.surface : onSurface ? theme.codebg : theme.codebg0,
      ...(paper ? { boxShadow: theme.elevSoft } : null) }}>
      <View style={{ minHeight: 44, paddingLeft: 14, paddingRight: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{lang || 'コード'}</Text>
        <CopyButton value={body} onCard={paper || onSurface} accessibilityLabel="コードをコピー" />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 12 }}>
        <Text selectable style={{ ...fontStyle('400', true), fontSize: 13, lineHeight: 21, color: theme.fg }}>{body}</Text>
      </ScrollView>
    </View>
  );
}

// Column widths from the text they hold: CJK about a full em, the rest about half (14 px cells).
function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += (ch.codePointAt(0) ?? 0) > 0x2e80 ? 14 : 7.8;
  return w;
}

function Table({ block, base, paper }: { block: Extract<MdBlock, { type: 'table' }>; base: BlockBase; paper: boolean }) {
  const { theme } = useTheme();
  const window = useWindowDimensions().width;
  const [avail, setAvail] = useState(window - 32);
  const count = Math.max(block.header.length, ...block.rows.map((r) => r.length));
  const widths = Array.from({ length: count }, (_, c) => {
    const texts = [block.header[c], ...block.rows.map((r) => r[c])].map((cell) => (cell ? plain(cell) : ''));
    return Math.min(260, Math.max(64, ...texts.map(textWidth)));
  });
  const natural = 14 + widths.reduce((a, w) => a + w + 14, 0);
  const width = Math.max(avail - 2, natural);
  const row = (cells: MdInline[][], head: boolean, r: number) => (
    <View key={r} style={{ flexDirection: 'row', paddingLeft: 14, backgroundColor: head ? theme.fill : undefined,
      borderTopWidth: !head && r > 0 ? 1 : 0, borderTopColor: theme.line }}>
      {widths.map((w, c) => (
        <View key={c} style={{ width: w, flexGrow: w, paddingRight: 14, paddingVertical: head ? 9 : 10 }}>
          <Text selectable style={{ fontSize: head ? 13 : 14, lineHeight: 20, ...fontStyle(head ? '600' : '400'),
            color: head ? theme.fg2 : base.color, textAlign: block.align[c] ?? 'left' }}>
            {cells[c] ? renderInline(cells[c], theme, { ...base, fontSize: 14, lineHeight: 20 }) : ''}
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    <View onLayout={(e) => setAvail(e.nativeEvent.layout.width)}
      style={{ borderRadius: paper ? 20 : 16, borderWidth: paper ? 0 : 1, borderColor: theme.line, overflow: 'hidden',
        ...(paper ? { backgroundColor: theme.surface, boxShadow: theme.elevSoft } : null) }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
        <View style={{ width }}>
          {row(block.header, true, -1)}
          {block.rows.map((cells, r) => row(cells, false, r))}
        </View>
      </ScrollView>
    </View>
  );
}

function ListBlock({ block, base, depth, onSurface, variant }: { block: Extract<MdBlock, { type: 'list' }>; base: BlockBase; depth: number; onSurface: boolean; variant: MarkdownVariant }) {
  const { theme } = useTheme();
  const digits = String(block.start + block.items.length - 1).length;
  const dot = (base.lineHeight - 5) / 2;
  return (
    <View style={{ gap: 6 }}>
      {block.items.map((item, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: block.ordered ? 6 : 10 }}>
          {block.ordered ? (
            <Text style={{ width: 10 + 8 * digits, ...TABULAR_NUMS, ...fontStyle(), fontSize: base.fontSize, lineHeight: base.lineHeight, color: theme.fg2 }}>
              {`${block.start + i}.`}
            </Text>
          ) : (
            <View style={{ width: 5, height: 5, marginTop: dot, borderRadius: 3,
              ...(depth > 0 ? { borderWidth: 1.5, borderColor: theme.fg2 } : { backgroundColor: theme.fg2 }) }} />
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Blocks blocks={item} base={base} depth={depth + 1} onSurface={onSurface} gap={6} variant={variant} />
          </View>
        </View>
      ))}
    </View>
  );
}

const HEADING: Record<number, [number, number]> = { 1: [22, 30], 2: [19, 28] };
const DOCUMENT_HEADING: Record<number, [number, number]> = { 1: [24, 32], 2: [20, 30], 3: [18, 28] };
const DOCUMENT_HEADING_TOP: Record<number, number> = { 1: 20, 2: 16 };

function Block({ block, base, depth, first, prev, onSurface, variant }: {
  block: MdBlock; base: BlockBase; depth: number; first: boolean; prev: MdBlock['type'] | undefined;
  onSurface: boolean; variant: MarkdownVariant;
}) {
  const { theme } = useTheme();
  const paper = variant === 'chat' && !onSurface;
  switch (block.type) {
    case 'heading': {
      const top = variant === 'document' && depth === 0;
      const [fontSize, lineHeight] = top ? DOCUMENT_HEADING[block.level] ?? [18, 28] : HEADING[block.level] ?? [17, 26];
      const afterTight = prev === 'heading' || prev === 'hr';
      const marginTop = first ? 0 : top
        ? (afterTight ? 0 : DOCUMENT_HEADING_TOP[block.level] ?? 12)
        : 6;
      const style: TextStyle = { marginTop, fontSize, lineHeight, ...fontStyle('600'), color: base.color };
      return (
        <Text selectable accessibilityRole="header" style={style}>
          {renderInline(block.children, theme, { ...base, fontSize, lineHeight })}
        </Text>
      );
    }
    case 'paragraph':
      return (
        <Text selectable style={[fontStyle(), { fontSize: base.fontSize, lineHeight: base.lineHeight, color: base.color }]}>
          {renderInline(block.children, theme, base)}
        </Text>
      );
    case 'code':
      return <CodeBlock lang={block.lang} text={block.text} onSurface={onSurface} paper={paper} />;
    case 'list':
      return <ListBlock block={block} base={base} depth={depth} onSurface={onSurface} variant={variant} />;
    case 'blockquote': {
      const quote = {
        quoted: true, fontSize: base.fontSize - 1, lineHeight: base.lineHeight - 2, color: theme.fg2,
        ...(base.linkColor ? { linkColor: base.linkColor } : {}),
      };
      return (
        <View style={{ paddingVertical: 2, paddingLeft: 14, borderLeftWidth: 3, borderLeftColor: theme.fill2 }}>
          <Blocks blocks={block.children} base={quote} depth={depth + 1} onSurface={onSurface} gap={6} variant={variant} />
        </View>
      );
    }
    case 'table':
      return <Table block={block} base={base} paper={paper} />;
    case 'hr':
      return <View style={{ height: 1, marginVertical: 6, backgroundColor: theme.line }} />;
  }
}

export function Blocks({ blocks, base, depth = 0, onSurface = false, gap, variant = 'chat' }: {
  blocks: MdBlock[];
  base: BlockBase;
  depth?: number;
  onSurface?: boolean;
  gap?: number;
  variant?: MarkdownVariant;
}) {
  return (
    <View style={{ gap: gap ?? (variant === 'document' ? 12 : 10) }}>
      {blocks.map((b, i) => (
        <Block key={i} block={b} base={base} depth={depth} first={i === 0} prev={i > 0 ? blocks[i - 1].type : undefined}
          onSurface={onSurface} variant={variant} />
      ))}
    </View>
  );
}

/** Markdown source → blocks, parsed once per text (a streaming reply re-parses only the part that grew). */
export const Markdown = memo(function Markdown({ text, base, onSurface, variant = 'chat' }: {
  text: string; base?: Partial<TextBase>; onSurface?: boolean; variant?: MarkdownVariant;
}) {
  const { theme } = useTheme();
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const style = useMemo<TextBase>(
    () => ({
      fontSize: 16,
      lineHeight: variant === 'document' ? 28 : 26,
      color: theme.fg,
      ...(variant === 'document' ? { linkColor: theme.dark ? theme.blue : theme.fg } : {}),
      ...base,
    }),
    [theme.fg, theme.dark, theme.blue, variant, base?.fontSize, base?.lineHeight, base?.color, base?.linkColor],
  );
  return <Blocks blocks={blocks} base={style} onSurface={onSurface} variant={variant} />;
});
