// Pieces the Connectors screens share: logo / letter / icon tiles, the status line of a badge, row pills, the main and
// quiet buttons with the connector icons, notices (error / offline / info / warn), the search field, chips, sheet
// fields and a pressable whose pressed colour is a mounted layer (Android Fabric drops a rounded view's radius when
// its backgroundColor flips between transparent and a colour, so state colours here are layers, never style flips).
// The components stay API-compatible with the Vault / Providers / Kanban screens that import them.
import React, { useEffect, useState } from 'react';
import {
  Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type PressableProps, type StyleProp, type TextInputProps,
  type TextStyle, type ViewStyle,
} from 'react-native';
import { SvgXml } from 'react-native-svg';
import { BrandMark, BrandTile, Spinner, StatusDot, Tap } from '../../components';
import type { Badge } from '../../hermes/connectors/connectors-format';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, TABULAR_NUMS, useTheme } from '../../theme';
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
 * A badge as the mock draws it: attention / error = a warning mark and warning words; working = a spinner;
 * otherwise the dot and fg2 words.
 */
export function StatusLine({ badge, small }: { badge: Badge; small?: boolean }) {
  const { theme } = useTheme();
  const text = { ...TABULAR_NUMS, ...fontStyle('400'), fontSize: small ? 13 : 14, lineHeight: small ? 18 : 20 };
  if (badge.tone === 'attention' || badge.tone === 'error') {
    const attention = badge.tone === 'attention';
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
        <Icon name={attention ? 'triangle-alert' : 'circle-alert'} size={small ? 14 : 15} strokeWidth={2.2} color={theme.warn} />
        <Text numberOfLines={1} style={[text, { flexShrink: 1, ...fontStyle('700'), color: theme.warn }]}>{badge.label}</Text>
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
        <Text numberOfLines={1} style={{ fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: disabled ? theme.fg2 : theme.fg }}>{label}</Text>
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
      {busy ? <Spinner size={16} color={fg} /> : icon ? <Icon name={icon} size={18} strokeWidth={2.2} color={fg} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: height >= 52 ? 16 : 15, ...fontStyle('700'), lineHeight: 22, color: fg }}>{label}</Text>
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
      {busy ? <Spinner size={14} color={disabled ? theme.fg2 : theme.invfg} /> : null}
      <Text style={{ fontSize: 15, ...fontStyle('700'), lineHeight: 20, color: disabled ? theme.fg2 : theme.invfg }}>{label}</Text>
    </Tap>
  );
}

/** The quiet action under a card or the last row of a page (接続をすべて解除 / このサーバーを削除): warning red. */
export function DangerLink({ label, icon, onPress, busy, style, row }: {
  label: string; icon: ConnectorIconName; onPress: () => void; busy?: boolean; style?: StyleProp<ViewStyle>;
  /** `row`: a full-width paper row (58 dp, red words) instead of the centred 48 dp text action. */
  row?: boolean;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={label} accessibilityState={{ busy: !!busy }} disabled={busy} onPress={onPress}
      style={[
        { flexDirection: 'row', alignItems: 'center', gap: row ? 12 : 8 },
        row ? { alignSelf: 'stretch', minHeight: 58, paddingHorizontal: 0 } : { alignSelf: 'center', height: 48, paddingHorizontal: 16 },
        style,
      ]}>
      {busy ? <Spinner size={row ? 19 : 16} color={theme.warn} /> : <Icon name={icon} size={row ? 21 : 18} strokeWidth={2} color={theme.warn} />}
      <Text style={{ fontSize: row ? 16 : 15, ...fontStyle('700'), lineHeight: row ? 23 : 20, color: theme.warn }}>{label}</Text>
    </Tap>
  );
}

// ---------------------------------------------------------------- notices & text
/**
 * A line in a fill box: `error` (warning-red circle-alert, announced), `offline` (cloud-off), `warn` (triangle-alert,
 * summary) or `info`; an optional ink action pill (再試行) at the right. `icon` overrides the tone's mark.
 */
export function Notice({ tone, text, action, onAction, actionLabel, icon, style }: {
  tone: 'error' | 'offline' | 'info' | 'warn'; text: React.ReactNode; action?: string; onAction?: () => void;
  actionLabel?: string; icon?: ConnectorIconName; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const mark = icon ?? (tone === 'error' ? 'circle-alert' : tone === 'offline' ? 'cloud-off' : tone === 'warn' ? 'triangle-alert' : 'info');
  const alert = tone === 'error';
  return (
    <View accessibilityRole={alert ? 'alert' : tone === 'warn' ? 'summary' : undefined}
      accessibilityLiveRegion={alert ? 'polite' : 'none'}
      style={[{ minHeight: 52, paddingLeft: 14, paddingRight: action ? 8 : 14, paddingVertical: 8, borderRadius: 18,
        backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', gap: 10 }, style]}>
      <Icon name={mark} size={19} strokeWidth={2.1} color={alert || tone === 'warn' ? theme.warn : theme.fg2} />
      <Text style={{ flex: 1, paddingVertical: 2, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg }}>{text}</Text>
      {action && onAction ? (
        <Tap accessibilityLabel={actionLabel ?? action} onPress={onAction} style={{ minHeight: 44, justifyContent: 'center' }}>
          <View style={{ minHeight: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: theme.inv, alignItems: 'center', justifyContent: 'center' }}>
            <Text numberOfLines={1} style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.invfg }}>{action}</Text>
          </View>
        </Tap>
      ) : null}
    </View>
  );
}

/** A fg2 note (14 / 22), with an optional leading icon on the first line. */
export function Note({ children, icon, style, center }: { children: string; icon?: ConnectorIconName; style?: StyleProp<ViewStyle>; center?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={[{ paddingHorizontal: 4, flexDirection: 'row', gap: 8, justifyContent: center ? 'center' : 'flex-start' }, style]}>
      {icon ? (
        <View style={{ height: 22, justifyContent: 'center' }}>
          <Icon name={icon} size={16} strokeWidth={2} color={theme.fg2} />
        </View>
      ) : null}
      <Text style={{ flexShrink: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 22, color: theme.fg2, textAlign: center ? 'center' : 'left' }}>{children}</Text>
    </View>
  );
}

/** A compact section heading used by sheets and cards (13 / 700 fg2) with an optional value at the right. */
export function Section({ title, aside, inset = 16, style }: { title: string; aside?: string; inset?: number; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ height: 40, paddingTop: 4, paddingHorizontal: inset, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }, style]}>
      <Text accessibilityRole="header" style={{ fontSize: 13, ...fontStyle('700'), lineHeight: 18, color: theme.fg2 }}>{title}</Text>
      {aside ? <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: theme.fg2 }}>{aside}</Text> : null}
    </View>
  );
}

/** A paper-slab section heading (18 / 700) with an optional count and a small action at the right. */
export function PageSection({ title, aside, action, style }: {
  title: string; aside?: string; action?: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{ minHeight: 44, marginTop: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }, style]}>
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 18, lineHeight: 25, color: theme.fg }}>{title}</Text>
        {aside ? <Text style={{ ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{aside}</Text> : null}
      </View>
      {action}
    </View>
  );
}

/** A 44 dp quiet header action (追加 / すべて) with a small leading or trailing +. */
export function MiniAction({ label, icon, onPress, disabled, accessibilityLabel, style }: {
  label: string; icon?: ConnectorIconName; onPress: () => void; disabled?: boolean; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <Tap accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={[{ minHeight: 44, paddingLeft: 12, paddingRight: 4, flexDirection: 'row', alignItems: 'center', gap: 5, opacity: disabled ? 0.45 : 1 }, style]}>
      {icon ? <Icon name={icon} size={18} strokeWidth={2.2} color={theme.fg2} /> : null}
      <Text style={{ ...fontStyle('700'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{label}</Text>
    </Tap>
  );
}

/** A page's paper slab: surface, 34 dp top corners and 20 dp side padding (the mock's .paper.slab). */
export function PageSlab({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ flexGrow: 1, backgroundColor: theme.surface, borderTopLeftRadius: 34, borderTopRightRadius: 34,
      paddingTop: 22, paddingHorizontal: 20 }, style]}>
      {children}
    </View>
  );
}

/** The big page heading on the stone background (29 / 700) with an optional subtitle and leading mark. */
export function PageHead({ title, subtitle, leading, children, style }: {
  title: string; subtitle?: string; leading?: React.ReactNode; children?: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{ paddingTop: 4, paddingHorizontal: 22, paddingBottom: 22, flexDirection: 'row', alignItems: 'center', gap: 12 }, style]}>
      {leading ? <View style={{ flexShrink: 0 }}>{leading}</View> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 29, lineHeight: 37, letterSpacing: -0.4, color: theme.fg }}>{title}</Text>
        {subtitle ? <Text style={{ marginTop: 4, ...fontStyle('700'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/** An empty / not-found message inside a paper slab (22 / 700 title, 15 / 26 fg2 body). */
export function Blank({ title, children, action, style }: {
  title: string; children?: string; action?: React.ReactNode; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  return (
    <View style={[{ paddingTop: 22, paddingBottom: 18, paddingHorizontal: 4, gap: 8 }, style]}>
      <Text accessibilityRole="header" style={{ ...fontStyle('700'), fontSize: 22, lineHeight: 31, color: theme.fg }}>{title}</Text>
      {children ? <Text style={{ ...fontStyle('400'), fontSize: 15, lineHeight: 26, color: theme.fg2 }}>{children}</Text> : null}
      {action}
    </View>
  );
}

/** A horizontal row of filter chips, full bleed inside a paper slab (20 dp inset). */
export function PillRow({ children, accessibilityLabel, style }: {
  children: React.ReactNode; accessibilityLabel?: string; style?: StyleProp<ViewStyle>;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}
      accessibilityRole={accessibilityLabel ? 'radiogroup' : undefined} accessibilityLabel={accessibilityLabel}
      style={[{ flexGrow: 0, marginHorizontal: -20 }, style]}
      contentContainerStyle={{ paddingHorizontal: 20, paddingVertical: 2, gap: 6, flexDirection: 'row', alignItems: 'center' }}>
      {children}
    </ScrollView>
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
/**
 * The search field (surface + elev by default; `flat` is the paper slab's fill pill), with an ink focus ring and a
 * clear button while it has words. 50 tall as a dock.
 */
export function SearchField({ value, onChangeText, placeholder, autoFocus, height = 44, style, onFocus, left, right, flat }: {
  onFocus?: () => void; left?: React.ReactNode; right?: React.ReactNode; flat?: boolean;
  value: string; onChangeText: (q: string) => void; placeholder: string; autoFocus?: boolean; height?: number; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const ring = focused ? `0 0 0 2.5px ${theme.inv}` : flat ? undefined : theme.elev;
  return (
    <View style={[{ height, paddingLeft: left ? 3 : height > 44 ? 16 : 15, paddingRight: value || right ? (height - 44) / 2 : 14,
      borderRadius: height / 2, backgroundColor: flat ? theme.fill : theme.surface, boxShadow: ring, flexDirection: 'row', alignItems: 'center', gap: 8 }, style]}>
      {left ?? <Icon name="search" size={18} strokeWidth={2.2} color={theme.fg2} />}
      <TextInput value={value} onFocus={(e) => { setFocused(true); onFocus?.(); }} onBlur={() => setFocused(false)} onChangeText={onChangeText}
        placeholder={placeholder} accessibilityLabel={placeholder} autoFocus={autoFocus}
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
 * A labelled field (lab + field): on the page it is raised (surface + elev, an ink focus ring and a warning-red ring
 * on `error`); on a sheet or a paper slab (`flat`) it is fill without a shadow. `mono` for names, addresses and keys.
 */
export function Field({ label, mono, left, right, flat, error, children, ...input }: Omit<TextInputProps, 'style'> & {
  label: string; mono?: boolean; left?: React.ReactNode; right?: React.ReactNode; flat?: boolean; error?: boolean; children?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const { onFocus, onBlur, ...rest } = input;
  const ring = error ? `0 0 0 2px ${theme.warn}` : focused ? `0 0 0 2.5px ${theme.inv}` : flat ? undefined : theme.elev;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ paddingHorizontal: 4, fontSize: 13, ...fontStyle('700'), lineHeight: 20, color: theme.fg2 }}>{label}</Text>
      <View style={{ height: 52, paddingLeft: 16, paddingRight: right ? 4 : 16, borderRadius: 18, backgroundColor: flat ? theme.fill : theme.surface,
        boxShadow: ring, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {left}
        <TextInput accessibilityLabel={label} placeholderTextColor={theme.fg2} cursorColor={theme.fg} selectionColor={theme.badge}
          onFocus={(e) => { setFocused(true); onFocus?.(e); }} onBlur={(e) => { setFocused(false); onBlur?.(e); }}
          style={{ flex: 1, height: 52, padding: 0, fontSize: mono ? 14 : 16, ...fontStyle('400', mono), color: theme.fg }}
          {...rest} />
        {right}
      </View>
      {children}
    </View>
  );
}

/** A filter chip (chip) in a 44 dp target; the chosen one is an inv layer mounted over the fill. */
export function Chip({ label, on, onPress, role = 'radio', count }: {
  label: string; on: boolean; onPress: () => void; role?: 'radio' | 'button'; count?: number;
}) {
  const { theme } = useTheme();
  const a11y = count === undefined ? label : `${label}、${count} 件`;
  return (
    <Tap accessibilityRole={role} accessibilityState={role === 'button' ? { selected: on } : { checked: on }} accessibilityLabel={a11y} onPress={onPress}
      style={{ height: 44, justifyContent: 'center' }}>
      <View style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: theme.fill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
        {on ? <Layer radius={22} color={theme.inv} /> : null}
        <Text numberOfLines={1} style={{ fontSize: 14, ...fontStyle('700'), lineHeight: 20, color: on ? theme.invfg : theme.fg }}>{label}</Text>
        {count !== undefined ? (
          <Text style={{ marginLeft: 5, ...TABULAR_NUMS, ...fontStyle('700'), fontSize: 13, lineHeight: 18, color: on ? theme.invfg : theme.fg }}>{count}</Text>
        ) : null}
      </View>
    </Tap>
  );
}

/** A radio mark (24 dp ring; the ink ring thickens when chosen). */
export function Radio({ on }: { on: boolean }) {
  const { theme } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ width: 24, height: 24, borderRadius: 12, borderWidth: on ? 7 : 2.5, borderColor: on ? theme.inv : theme.fg2 }} />
  );
}

/** Two lines of a list row: the name (16 / 700) and what is under it. */
export function TwoLine({ title, children, titleStyle }: { title: string; children?: React.ReactNode; titleStyle?: StyleProp<TextStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
      <Text numberOfLines={1} style={[{ fontSize: 16, ...fontStyle('700'), lineHeight: 22, color: theme.fg }, titleStyle]}>{title}</Text>
      {typeof children === 'string' ? (
        <Text numberOfLines={1} style={{ ...TABULAR_NUMS, ...fontStyle('400'), fontSize: 14, lineHeight: 20, color: theme.fg2 }}>{children}</Text>
      ) : children}
    </View>
  );
}
