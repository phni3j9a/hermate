// D-ChatRich: a reply's Markdown drawn with Text and View only. Headings, paragraphs (16/26), inline code, fenced
// code with a copy button, lists, quotes, tables and rules. Links open only for http(s) and mailto.
import React, { memo, useMemo, useState } from 'react';
import { Linking, ScrollView, Text, View, useWindowDimensions, type TextStyle } from 'react-native';
import { Tap } from '../../../components';
import { useTheme, type Theme } from '../../../theme';
import { parseMarkdown, type MdBlock, type MdInline } from '../logic/markdown';
import { MONO } from './format';
import { useCopy } from './hooks';
import { Icon } from './Icon';

export interface TextBase {
  fontSize: number;
  lineHeight: number;
  color: string;
}

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

function openLink(url: string) {
  if (SAFE_LINK.test(url)) void Linking.openURL(url).catch(() => {});
}

function renderInline(nodes: MdInline[], theme: Theme, base: TextBase): React.ReactNode[] {
  return nodes.map((n, i) => {
    switch (n.type) {
      case 'text':
        return n.text;
      case 'break':
        return '\n';
      case 'code':
        // A nested Text cannot take padding or a radius; no-break spaces stand in for the mock's 6 px sides.
        return (
          <Text key={i} style={{ fontFamily: MONO, fontSize: Math.round(base.fontSize * 0.84 * 2) / 2, backgroundColor: theme.fill, color: theme.fg }}>
            {'\u00A0' + n.text + '\u00A0'}
          </Text>
        );
      case 'strong':
        return (
          <Text key={i} style={{ fontWeight: '600' }}>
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
            style={{ color: theme.blue, textDecorationLine: 'underline' }}>
            {renderInline(n.children, theme, base)}
          </Text>
        );
    }
  });
}

function plain(nodes: MdInline[]): string {
  return nodes.map((n) => ('text' in n ? n.text : 'children' in n ? plain(n.children) : '\n')).join('');
}

function CodeBlock({ lang, text, onSurface }: { lang: string; text: string; onSurface: boolean }) {
  const { theme } = useTheme();
  const { copied, copy } = useCopy();
  const body = text.replace(/\n+$/, '');
  return (
    <View style={{ borderRadius: 16, backgroundColor: onSurface ? theme.codebg : theme.codebg0, overflow: 'hidden' }}>
      <View style={{ height: 40, paddingLeft: 14, paddingRight: 4, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text numberOfLines={1} style={{ flexShrink: 1, fontFamily: MONO, fontSize: 12, lineHeight: 16, color: theme.fg2 }}>{lang || 'コード'}</Text>
        <Tap
          accessibilityLabel={copied ? 'コピーしました' : 'コードをコピー'}
          onPress={() => void copy(body)}
          style={{ height: 44, marginVertical: -2, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 5 }}
        >
          {copied ? <Icon name="check" size={14} strokeWidth={2.6} color={theme.green} /> : <Icon name="copy" size={14} strokeWidth={2.2} color={theme.fg2} />}
          <Text style={{ fontSize: 12, fontWeight: '600', color: theme.fg2 }}>{copied ? 'コピーしました' : 'コピー'}</Text>
        </Tap>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled
        contentContainerStyle={{ paddingHorizontal: 14, paddingBottom: 12 }}>
        <Text selectable style={{ fontFamily: MONO, fontSize: 13, lineHeight: 21, color: theme.fg }}>{body}</Text>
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

function Table({ block, base }: { block: Extract<MdBlock, { type: 'table' }>; base: TextBase }) {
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
          <Text selectable style={{ fontSize: head ? 13 : 14, lineHeight: 20, fontWeight: head ? '600' : '400',
            color: head ? theme.fg2 : base.color, textAlign: block.align[c] ?? 'left' }}>
            {cells[c] ? renderInline(cells[c], theme, { ...base, fontSize: 14, lineHeight: 20 }) : ''}
          </Text>
        </View>
      ))}
    </View>
  );
  return (
    <View onLayout={(e) => setAvail(e.nativeEvent.layout.width)}
      style={{ borderRadius: 16, borderWidth: 1, borderColor: theme.line, overflow: 'hidden' }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} nestedScrollEnabled>
        <View style={{ width }}>
          {row(block.header, true, -1)}
          {block.rows.map((cells, r) => row(cells, false, r))}
        </View>
      </ScrollView>
    </View>
  );
}

function ListBlock({ block, base, depth, onSurface }: { block: Extract<MdBlock, { type: 'list' }>; base: TextBase; depth: number; onSurface: boolean }) {
  const { theme } = useTheme();
  const digits = String(block.start + block.items.length - 1).length;
  const dot = (base.lineHeight - 5) / 2;
  return (
    <View style={{ gap: 6 }}>
      {block.items.map((item, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: block.ordered ? 6 : 10 }}>
          {block.ordered ? (
            <Text style={{ width: 10 + 8 * digits, fontSize: base.fontSize, lineHeight: base.lineHeight, color: theme.fg2 }}>
              {`${block.start + i}.`}
            </Text>
          ) : (
            <View style={{ width: 5, height: 5, marginTop: dot, borderRadius: 3,
              ...(depth > 0 ? { borderWidth: 1.5, borderColor: theme.fg2 } : { backgroundColor: theme.fg2 }) }} />
          )}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Blocks blocks={item} base={base} depth={depth + 1} onSurface={onSurface} gap={6} />
          </View>
        </View>
      ))}
    </View>
  );
}

const HEADING: Record<number, [number, number]> = { 1: [22, 30], 2: [19, 28] };

function Block({ block, base, depth, first, onSurface }: { block: MdBlock; base: TextBase; depth: number; first: boolean; onSurface: boolean }) {
  const { theme } = useTheme();
  switch (block.type) {
    case 'heading': {
      const [fontSize, lineHeight] = HEADING[block.level] ?? [17, 26];
      const style: TextStyle = { marginTop: first ? 0 : 6, fontSize, lineHeight, fontWeight: '600', color: base.color };
      return (
        <Text selectable accessibilityRole="header" style={style}>
          {renderInline(block.children, theme, { ...base, fontSize, lineHeight })}
        </Text>
      );
    }
    case 'paragraph':
      return (
        <Text selectable style={base}>
          {renderInline(block.children, theme, base)}
        </Text>
      );
    case 'code':
      return <CodeBlock lang={block.lang} text={block.text} onSurface={onSurface} />;
    case 'list':
      return <ListBlock block={block} base={base} depth={depth} onSurface={onSurface} />;
    case 'blockquote': {
      const quote = { fontSize: base.fontSize - 1, lineHeight: base.lineHeight - 2, color: theme.fg2 };
      return (
        <View style={{ paddingVertical: 2, paddingLeft: 14, borderLeftWidth: 3, borderLeftColor: theme.fill2 }}>
          <Blocks blocks={block.children} base={quote} depth={depth + 1} onSurface={onSurface} gap={6} />
        </View>
      );
    }
    case 'table':
      return <Table block={block} base={base} />;
    case 'hr':
      return <View style={{ height: 1, marginVertical: 6, backgroundColor: theme.line }} />;
  }
}

export function Blocks({ blocks, base, depth = 0, onSurface = false, gap = 10 }: {
  blocks: MdBlock[];
  base: TextBase;
  depth?: number;
  onSurface?: boolean;
  gap?: number;
}) {
  return (
    <View style={{ gap }}>
      {blocks.map((b, i) => (
        <Block key={i} block={b} base={base} depth={depth} first={i === 0} onSurface={onSurface} />
      ))}
    </View>
  );
}

/** Markdown source → blocks, parsed once per text (a streaming reply re-parses only the part that grew). */
export const Markdown = memo(function Markdown({ text, base, onSurface }: { text: string; base?: Partial<TextBase>; onSurface?: boolean }) {
  const { theme } = useTheme();
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const style = useMemo<TextBase>(
    () => ({ fontSize: 16, lineHeight: 26, color: theme.fg, ...base }),
    [theme.fg, base?.fontSize, base?.lineHeight, base?.color],
  );
  return <Blocks blocks={blocks} base={style} onSurface={onSurface} />;
});
