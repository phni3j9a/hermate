// Pieces the Connectors screens share: logo / letter / icon tiles, the status line of a badge, row pills, the main and
// quiet buttons with the connector icons, notices (error / offline / info), the search field, chips, sheet fields and
// a pressable whose pressed colour is a mounted layer (Android Fabric drops a rounded view's radius when its
// backgroundColor flips between transparent and a colour, so state colours here are layers, never style flips).
import React, { useEffect, useState } from 'react';
import {
  Image, Pressable, StyleSheet, Text, TextInput, View, type PressableProps, type StyleProp, type TextInputProps,
  type TextStyle, type ViewStyle,
} from 'react-native';
import { SvgXml } from 'react-native-svg';
import { BrandMark, BrandTile, Spinner, StatusDot, Tap } from '../../components';
import type { Badge } from '../../hermes/connectors/connectors-format';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, MONO, TABULAR_NUMS, useTheme } from '../../theme';
import { brandKey } from '../../theme/brand-icons';
import { Icon, type ConnectorIconName } from './icons';

/** describeError's text for NEEDS_NOUS_AUTH (connectors-api REASON_TEXT). */
export const NOUS_NEEDED = 'Nous アカウントへのサインインが必要です';

/** A name before Japanese particles: a space after a Latin end ("Gmail をつなぐ", "カレンダーをつなぐ"). */
export const spaced = (name: string) => name + (name.charCodeAt(name.length - 1) < 128 ? ' ' : '');


// ---------------------------------------------------------------- pressables
/** A layer over a rounded view (the base colour or the pressed fill). */
export function Layer({ radius, color }: { radius: number; color: string }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, backgroundColor: color }]} />;
}

type PressProps = Omit<PressableProps, 'style' | 'children'> & {
  radius?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
};

/** A row that shows `fill` while pressed as a mounted layer (popover rows, rows on the page background). */
export function LayerPress({ radius = 0, style, children, accessibilityRole = 'button', ...rest }: PressProps) {
  const { theme } = useTheme();
  return (
    <Pressable accessibilityRole={accessibilityRole} style={style} {...rest}>
      {({ pressed }) => (
        <>
          {pressed ? <Layer radius={radius} color={theme.fill} /> : null}
          {children}
        </>
      )}
    </Pressable>
  );
}

// ---------------------------------------------------------------- tiles
type LogoData = { svg: string } | { img: true } | null;
const logos = new Map<string, Promise<LogoData>>();
/** Logos already fetched, so a row mounted again draws its logo at once. */
const ready = new Map<string, LogoData>();

/** Fetches a logo once per app run: SVG text (drawn with react-native-svg), a raster image, or nothing. */
function loadLogo(url: string): Promise<LogoData> {
  let pending = logos.get(url);
  if (!pending) {
    pending = fetch(url)
      .then(async (r): Promise<LogoData> => {
        if (!r.ok) return null;
        const type = r.headers.get('content-type') ?? '';
        if (type.includes('svg')) {
          const xml = await r.text();
          return xml.includes('<svg') ? { svg: xml } : null;
        }
        return type.startsWith('image/') ? { img: true } : null;
      })
      .then((d) => {
        ready.set(url, d);
        return d;
      })
      .catch(() => {
        logos.delete(url); // a later mount tries again
        return null;
      });
    logos.set(url, pending);
  }
  return pending;
}

const quiet = () => {};

const TILE = { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' } as const;

/** `bare`: the mark without the tile's colour, for a tile drawn around it (the tab's row of connected apps). */
type LogoProps = { url: string | null | undefined; slug?: string; name: string; onCard?: boolean; muted?: boolean; bare?: boolean };

function Mark({ slug, name, color, bare, onCard }: { slug?: string; name: string; color?: string; bare?: boolean; onCard?: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[TILE, { backgroundColor: bare ? undefined : onCard ? theme.fill2 : theme.fill }]}>
      <BrandMark slug={slug} name={name} size={23} color={color} />
    </View>
  );
}

export function Logo({ url, slug, name, onCard, muted, bare }: LogoProps) {
  const { theme } = useTheme();
  if (muted) return <Mark slug={slug} name={name} color={theme.fg2} onCard={onCard} />;
  if (currentAccount().demo || brandKey(slug) || brandKey(name) || !url) return bare ? <Mark slug={slug} name={name} bare /> : <BrandTile slug={slug} name={name} onCard={onCard} />;
  return <RemoteLogo key={url} url={url} name={name} onCard={onCard} bare={bare} />;
}

function RemoteLogo({ url, name, onCard, bare }: LogoProps) {
  const { theme } = useTheme();
  const [logo, setLogo] = useState<LogoData>(() => (url ? ready.get(url) ?? null : null));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setFailed(false);
    if (!url || !/^https?:\/\//.test(url)) setLogo(null);
    else if (ready.has(url)) setLogo(ready.get(url) ?? null);
    else void loadLogo(url).then((d) => { if (live) setLogo(d); });
    return () => { live = false; };
  }, [url]);
  const shown = logo && !failed ? logo : null;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[TILE, { backgroundColor: bare ? undefined : onCard ? theme.fill2 : theme.fill }]}>
      {shown && 'svg' in shown ? (
        // a mark it cannot parse falls back to the letter (onError runs during render, so it only keeps quiet)
        <SvgXml xml={shown.svg} width={26} height={26} onError={quiet} fallback={<BrandMark name={name} />} />
      ) : shown && url ? (
        <Image source={{ uri: url }} style={{ width: 26, height: 26 }} resizeMode="contain" onError={() => setFailed(true)} />
      ) : (
        <BrandMark name={name} />
      )}
    </View>
  );
}

export function LetterTile(props: { name: string; onCard?: boolean }) {
  return <BrandTile {...props} />;
}

export function McpTile({ name, onCard, bare }: { name: string; onCard?: boolean; bare?: boolean }) {
  if (brandKey(name) === 'context7') return <IconTile icon="book-open" onCard={onCard} bare={bare} />;
  return bare ? <Mark name={name} bare /> : <BrandTile name={name} onCard={onCard} />;
}

/** The 44 dp tile with an icon (22 / 1.9). */
export function IconTile({ icon, onCard, bare }: { icon: ConnectorIconName; onCard?: boolean; bare?: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[TILE, { backgroundColor: bare ? undefined : onCard ? theme.fill2 : theme.fill }]}>
      <Icon name={icon} size={22} strokeWidth={1.9} />
    </View>
  );
}

// ---------------------------------------------------------------- status
/**
 * A badge as the mock draws it: attention / error = a mark and the words in 600 fg; working = a spinner;
 * otherwise the dot and fg2 words.
 */
export function StatusLine({ badge, small }: { badge: Badge; small?: boolean }) {
  const { theme } = useTheme();
  const text = { ...TABULAR_NUMS, ...fontStyle('400'), fontSize: small ? 13 : 14, lineHeight: small ? 18 : 20 };
  if (badge.tone === 'attention' || badge.tone === 'error') {
    const attention = badge.tone === 'attention';
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name={attention ? 'triangle-alert' : 'circle-x'} size={small ? 14 : 15} strokeWidth={2.2} color={attention ? theme.yellow : theme.red} />
        <Text numberOfLines={1} style={[text, { flexShrink: 1, ...fontStyle('600'), color: theme.fg }]}>{badge.label}</Text>
      </View>
    );
  }
  if (badge.tone === 'busy') return <Waiting label={badge.label} small={small} />;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <StatusDot tone={badge.tone} />
      <Text numberOfLines={1} style={[text, { flexShrink: 1, color: theme.fg2 }]}>{badge.label}</Text>
    </View>
  );
}

/** A spinner and fg2 words (ブラウザでの許可を待っています). */
export function Waiting({ label, small }: { label: string; small?: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <Spinner size={small ? 12 : 13} />
      <Text numberOfLines={1} style={{ flexShrink: 1, ...fontStyle('400'), fontSize: small ? 13 : 14, lineHeight: small ? 18 : 20, color: theme.fg2 }}>{label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- buttons
export function PlusCircleButton({ accessibilityLabel, onPress, busy = false, disabled = false }: {
  accessibilityLabel: string; onPress: () => void; busy?: boolean; disabled?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={accessibilityLabel} accessibilityState={{ disabled: disabled || busy, busy }} disabled={disabled || busy}
      onPress={onPress} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: theme.fill, opacity: disabled ? 0.6 : 1,
        alignItems: 'center', justifyContent: 'center' }}>
        {busy ? <Spinner size={16} /> : <Icon name="plus" size={18} strokeWidth={2.2} color={theme.fg} />}
      </View>
    </Tap>
  );
}

/**
 * A small action in a row (pillhit + pill, pill2 on a card). `busy` shows a spinner; the pill is keyed by its state so
 * a change remounts it instead of recolouring it.
 */
export function RowPill({ label, onPress, icon, onCard, busy, disabled, accessibilityLabel }: {
  label: string; onPress: () => void; icon?: ConnectorIconName; onCard?: boolean; busy?: boolean; disabled?: boolean; accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  const off = disabled || busy;
  return (
    <Tap accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off}
      onPress={onPress} style={{ height: 44, justifyContent: 'center' }}>
      <View key={busy ? 'busy' : disabled ? 'off' : 'on'}
        style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: onCard ? theme.fill2 : theme.fill,
          flexDirection: 'row', alignItems: 'center', gap: 6, opacity: disabled ? 0.6 : 1 }}>
        {busy ? <Spinner size={14} /> : icon ? <Icon name={icon} size={15} strokeWidth={2.2} /> : null}
        <Text numberOfLines={1} style={{ fontSize: 14, ...fontStyle('600'), color: disabled ? theme.fg2 : theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

/**
 * The 52 dp main action (primary, inv) or the 48–52 dp quiet one (secondary, fill2), with a connector icon; `busy`
 * shows a spinner and blocks presses. The background is a layer keyed by state.
 */
export function MainButton({ label, onPress, icon, tone = 'primary', busy, disabled, height = 52, accessibilityLabel, style }: {
  label: string; onPress: () => void; icon?: ConnectorIconName; tone?: 'primary' | 'secondary'; busy?: boolean; disabled?: boolean;
  height?: number; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const primary = tone === 'primary' && !disabled;
  const fg = primary ? theme.invfg : disabled ? theme.fg2 : theme.fg;
  const radius = height / 2;
  return (
    <Tap accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      disabled={disabled || busy} onPress={onPress}
      style={[{ height, borderRadius: radius, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 18 }, style]}>
      <Layer key={primary ? 'inv' : 'fill'} radius={radius} color={primary ? theme.inv : tone === 'primary' ? theme.fill : theme.fill2} />
      {busy ? <Spinner size={16} /> : icon ? <Icon name={icon} size={18} strokeWidth={2.2} color={fg} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: height >= 52 ? 16 : 15, ...fontStyle('600'), color: fg }}>{label}</Text>
    </Tap>
  );
}

/** The header's text action: hact (inv) when it can act, hactoff (fill, fg2) when not; a spinner while it works. */
export function HeaderAction({ label, onPress, disabled, busy }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} disabled={disabled || busy} onPress={onPress}
      style={{ height: 44, minWidth: 64, paddingHorizontal: 18, borderRadius: 22, boxShadow: disabled ? undefined : theme.elev,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      <Layer key={disabled ? 'off' : 'on'} radius={22} color={disabled ? theme.fill : theme.inv} />
      {busy ? <Spinner size={14} /> : null}
      <Text style={{ fontSize: 15, ...fontStyle('600'), color: disabled ? theme.fg2 : theme.invfg }}>{label}</Text>
    </Tap>
  );
}

/** The quiet action under the cards (接続を解除 / このサーバーを削除): a 48 dp text button with a red icon. */
export function DangerLink({ label, icon, onPress, busy, style }: {
  label: string; icon: ConnectorIconName; onPress: () => void; busy?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ busy: !!busy }} disabled={busy} onPress={onPress}
      style={[{ alignSelf: 'center', height: 48, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>
      {busy ? <Spinner size={16} /> : <Icon name={icon} size={18} strokeWidth={2} color={theme.red} />}
      <Text style={{ fontSize: 15, ...fontStyle('600'), color: theme.fg }}>{label}</Text>
    </Tap>
  );
}

// ---------------------------------------------------------------- notices & text
/**
 * A line in a fill box: `error` (red circle-alert, announced), `offline` (cloud-off) or `info`; an optional action
 * pill (再試行) at the right.
 */
export function Notice({ tone, text, action, onAction, style }: {
  tone: 'error' | 'offline' | 'info'; text: string; action?: string; onAction?: () => void; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const icon: ConnectorIconName = tone === 'error' ? 'circle-alert' : tone === 'offline' ? 'cloud-off' : 'info';
  return (
    <View accessibilityRole={tone === 'error' ? 'alert' : undefined} accessibilityLiveRegion={tone === 'error' ? 'polite' : 'none'}
      style={[{ minHeight: 52, paddingLeft: 14, paddingRight: action ? 6 : 14, paddingVertical: 4, borderRadius: 16,
        backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>
      <Icon name={icon} size={17} strokeWidth={2.2} color={tone === 'error' ? theme.red : theme.fg2} />
      <Text style={{ flex: 1, paddingVertical: 8, ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg }}>{text}</Text>
      {action && onAction ? <RowPill label={action} onPress={onAction} onCard /> : null}
    </View>
  );
}

/** A fg2 note (13 / 20), with an optional leading icon on the first line. */
export function Note({ children, icon, style, center }: { children: string; icon?: ConnectorIconName; style?: StyleProp<ViewStyle>; center?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={[{ paddingHorizontal: 4, flexDirection: 'row', gap: 8, justifyContent: center ? 'center' : 'flex-start' }, style]}>
      {icon ? (
        <View style={{ height: 20, justifyContent: 'center' }}>
          <Icon name={icon} size={15} strokeWidth={2} color={theme.fg2} />
        </View>
      ) : null}
      <Text style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 13, lineHeight: 20, color: theme.fg2, textAlign: center ? 'center' : 'left' }}>{children}</Text>
    </View>
  );
}

/** A section heading (sect) with an optional value at the right (3 / 5 許可). `inset` 4 above a card in a padded page. */
export function Section({ title, aside, inset = 16, style }: { title: string; aside?: string; inset?: number; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ height: 40, paddingTop: 4, paddingHorizontal: inset, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, style]}>
      <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('600'), color: theme.fg2 }}>{title}</Text>
      {aside ? <Text style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 13, color: theme.fg2 }}>{aside}</Text> : null}
    </View>
  );
}

/** A centred spinner TalkBack can name. */
export function Loading({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View accessible accessibilityLabel="読み込んでいます" style={[{ minHeight: 120, alignItems: 'center', justifyContent: 'center' }, style]}>
      <Spinner size={24} />
    </View>
  );
}

// ---------------------------------------------------------------- inputs
/** The search field (search on surface + elev), with a clear button while it has words; 50 tall as a dock. */
export function SearchField({ value, onChangeText, placeholder, autoFocus, height = 44, style, onFocus, left, right }: {
  onFocus?: () => void; left?: React.ReactNode; right?: React.ReactNode;
  value: string; onChangeText: (q: string) => void; placeholder: string; autoFocus?: boolean; height?: number; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{ height, paddingLeft: left ? 3 : height > 44 ? 16 : 14, paddingRight: value || right ? (height - 44) / 2 : 14, borderRadius: height / 2, backgroundColor: theme.surface,
      boxShadow: theme.elev, flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>
      {left ?? <Icon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />}
      <TextInput value={value} onFocus={onFocus} onChangeText={onChangeText} placeholder={placeholder} accessibilityLabel={placeholder} autoFocus={autoFocus}
        returnKeyType="search" autoCorrect={false} autoCapitalize="none" placeholderTextColor={theme.fg2} cursorColor={theme.fg}
        selectionColor={theme.badge} style={{ flex: 1, height, padding: 0, ...fontStyle('400'), fontSize: 15, color: theme.fg }} />
      {value ? (
        <Tap accessibilityLabel="入力を消す" onPress={() => onChangeText('')} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="circle-x" size={18} strokeWidth={2} color={theme.fg2} />
        </Tap>
      ) : right}
    </View>
  );
}

/**
 * A labelled field (lab + field): on the page it is raised (surface + elev, a red ring on `error`); on a sheet or a
 * card (`flat`) it is fill2 without a shadow. `mono` for names, addresses and keys.
 */
export function Field({ label, mono, left, right, flat, error, children, ...input }: Omit<TextInputProps, 'style'> & {
  label: string; mono?: boolean; left?: React.ReactNode; right?: React.ReactNode; flat?: boolean; error?: boolean; children?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const ring = error ? `0 0 0 1.5px ${theme.red}` : flat ? undefined : theme.elev;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ paddingHorizontal: 4, fontSize: 13, ...fontStyle('600'), lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      <View style={{ height: 52, paddingLeft: 16, paddingRight: right ? 4 : 16, borderRadius: 16, backgroundColor: flat ? theme.fill2 : theme.surface,
        boxShadow: ring, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {left}
        <TextInput accessibilityLabel={label} placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          style={{ flex: 1, height: 52, padding: 0, fontSize: mono ? 14 : 16, ...fontStyle('400'), ...(mono && { fontFamily: MONO }), color: theme.fg }}
          {...input} />
        {right}
      </View>
      {children}
    </View>
  );
}

/** A filter chip (chip) in a 44 dp target; the chosen one is an inv layer mounted over the fill. */
export function Chip({ label, on, onPress, role = 'radio' }: { label: string; on: boolean; onPress: () => void; role?: 'radio' | 'button' }) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityRole={role} accessibilityState={role === 'button' ? { selected: on } : { checked: on }} accessibilityLabel={label} onPress={onPress}
      style={{ height: 44, justifyContent: 'center' }}>
      <View style={{ height: 30, paddingHorizontal: 12, borderRadius: 15, backgroundColor: theme.fill, justifyContent: 'center' }}>
        {on ? <Layer radius={15} color={theme.inv} /> : null}
        <Text numberOfLines={1} style={{ fontSize: 13, ...fontStyle('500'), lineHeight: 20, color: on ? theme.invfg : theme.fg }}>{label}</Text>
      </View>
    </Tap>
  );
}

/** A radio mark (22 dp ring; the dot is mounted when chosen). */
export function Radio({ on }: { on: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? theme.inv : theme.fg2, alignItems: 'center', justifyContent: 'center' }}>
      {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.inv }} /> : null}
    </View>
  );
}

/** Two lines of a list row: the name (16 / 600) and what is under it. */
export function TwoLine({ title, children, titleStyle }: { title: string; children?: React.ReactNode; titleStyle?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Text numberOfLines={1} style={[{ fontSize: 16, ...fontStyle('600'), lineHeight: 22, color: theme.fg }, titleStyle]}>{title}</Text>
      {typeof children === 'string' ? (
        <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{children}</Text>
      ) : children}
    </View>
  );
}
