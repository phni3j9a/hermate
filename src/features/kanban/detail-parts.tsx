// Small pieces of the task detail screen: a copy icon target, the stage banner,
// an assignee row (BotFace + name like the cards / pickers), a paper row and a
// two-column metadata row used by the run inspect sheet.
import React from 'react';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { AppIcon, PressableRow, Spinner, Tap, faceColors, faceOf } from '../../components';
import type { KanbanWorkflow } from '../../hermes/kanban/types';
import { stageHelp, stageIcon, stageLabel } from '../../hermes/kanban/workflow';
import { AGENT_PALETTE, agentColor, fontStyle, useTheme } from '../../theme';
import { useBot } from '../bots/use-bot';
import { AssigneeFace, PaperRow, useAgentName } from './parts';

/** A 44 dp copy icon button used beside the task id and title. */
export function CopyTap({ label, onPress }: { label: string; onPress: () => void }) {
  const { theme } = useTheme();
  return (
    <Tap haptic="light" accessibilityLabel={label} onPress={onPress}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <AppIcon name="copy" size={17} strokeWidth={2.1} color={theme.fg2} />
    </Tap>
  );
}

/** The stage banner at the top of the paper slab (mock .stg). Blocked/running use the agent colour. */
export function StageBanner({ stage, workflow, assignee, note, style }: {
  stage: string; workflow?: KanbanWorkflow; assignee?: string | null; note?: string | null; style?: StyleProp<ViewStyle>;
}) {
  const { theme } = useTheme();
  const { face, meta } = useBot(assignee ?? '');
  const working = stage === 'blocked' || stage === 'running';
  const accent = working
    ? (assignee
      ? faceColors(faceOf(face), theme, meta.color).head
      : agentColor(AGENT_PALETTE[0].light, theme.dark))
    : null;
  const textColor = accent && theme.dark ? theme.bg : theme.fg;
  const help = (note ?? '').trim() || stageHelp(stage);
  const label = stageLabel(stage, workflow);
  return (
    <View accessible accessibilityLabel={help ? `${label}、${help}` : label}
      style={[{ minHeight: 48, borderRadius: 20, paddingVertical: 12, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'baseline', gap: 12, backgroundColor: accent ?? theme.fill }, style]}>
      <Text style={{ flexShrink: 1, ...fontStyle('700'), fontSize: 17, lineHeight: 24, color: textColor }}>{label}</Text>
      {help ? (
        <Text style={{ flex: 1, ...fontStyle('400'), fontSize: 14, lineHeight: 21, color: accent ? textColor : theme.fg2 }}>{help}</Text>
      ) : null}
    </View>
  );
}

/** Assignee row matching the paper rows: face leading, `担当` label, and the assignee's name at the right. */
export function PersonRow({ label, name, onPress, first }: {
  label: string; name?: string | null; onPress?: () => void; first?: boolean;
}) {
  const { theme } = useTheme();
  const nameOf = useAgentName();
  const shown = name?.trim() ?? '';
  const display = shown ? nameOf(shown) : '未割当';
  const leading = shown ? (
    <AssigneeFace name={shown} size={34} />
  ) : (
    <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: theme.fill, alignItems: 'center', justifyContent: 'center' }}>
      <AppIcon name="user-round" size={17} strokeWidth={2} color={theme.fg2} />
    </View>
  );
  return (
    <PaperRow first={first} title={label} leading={leading} value={display}
      accessibilityLabel={`${label}、${display}`} onPress={onPress} />
  );
}

/** A circular stage glyph used by the destination lists in the move / bulk sheets. */
export function StageGlyphTile({ stage, workflow, size = 36 }: {
  stage: string; workflow: KanbanWorkflow; size?: number;
}) {
  const { theme } = useTheme();
  return (
    <View style={{
      width: size, height: size, borderRadius: size / 2, backgroundColor: theme.fill,
      alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ fontSize: size * 0.4, lineHeight: size * 0.55, color: theme.fg2 }}>
        {stageIcon(stage, workflow)}
      </Text>
    </View>
  );
}

/** One destination / status row shared by StageMoveSheet and BulkActionSheet: same
 *  stage heading typography (label + help) and optional explanatory note. */
export function StageOptionRow({
  stage, workflow, onPress, disabled, busy, note, first, accessibilityLabel, trailing,
}: {
  stage: string; workflow: KanbanWorkflow; onPress: () => void; disabled?: boolean; busy?: boolean;
  note?: string; first?: boolean; accessibilityLabel?: string; trailing?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const label = stageLabel(stage, workflow);
  const help = stageHelp(stage);
  const spoken = accessibilityLabel ?? [label, help, note].filter(Boolean).join('、');
  return (
    <PressableRow
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={onPress}
      style={{
        minHeight: 58, paddingHorizontal: 8, paddingVertical: 8, borderRadius: 16,
        borderTopWidth: first ? 0 : 1, borderTopColor: theme.line,
        flexDirection: 'row', alignItems: 'center', gap: 10, opacity: disabled ? 0.55 : 1,
      }}
    >
      <StageGlyphTile stage={stage} workflow={workflow} size={36} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ ...fontStyle('700'), fontSize: 16, lineHeight: 23, color: theme.fg }}>
          {label}
        </Text>
        {help ? (
          <Text numberOfLines={2} style={{ ...fontStyle('400'), fontSize: 13.5, lineHeight: 20, color: theme.fg2 }}>
            {help}
          </Text>
        ) : null}
        {note ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 5, marginTop: 2 }}>
            <View style={{ height: 18, justifyContent: 'center' }}>
              <AppIcon name="info" size={14} strokeWidth={2.2} color={theme.fg2} />
            </View>
            <Text style={{ flex: 1, ...fontStyle('700'), fontSize: 12.5, lineHeight: 18, color: theme.fg }}>
              {note}
            </Text>
          </View>
        ) : null}
      </View>
      {busy ? <Spinner size={16} /> : (trailing ?? (
        <View style={{ opacity: 0.5 }}>
          <AppIcon name="chevron-right" size={17} strokeWidth={2.2} color={theme.fg2} />
        </View>
      ))}
    </PressableRow>
  );
}

/** A two-column metadata row inside a sheet (label on the left, wrapping value on the right). */
export function MetaRow({ label, value, mono, first, children }: {
  label: string; value?: string; mono?: boolean; first?: boolean; children?: React.ReactNode;
}) {
  const { theme } = useTheme();
  const text = value ?? '';
  return (
    <View accessible={children == null} accessibilityLabel={children == null ? `${label}、${text}` : undefined}
      style={{
        minHeight: 44, paddingVertical: 8, flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12,
        borderTopWidth: first ? 0 : 1, borderTopColor: theme.line,
      }}>
      <Text style={{ flexShrink: 0, maxWidth: '42%', ...fontStyle('600'), fontSize: 14, lineHeight: 21, color: theme.fg2 }}>{label}</Text>
      <View style={{ flex: 1, alignItems: 'flex-end' }}>
        {children ?? (
          <Text selectable={!!text}
            style={{
              alignSelf: 'stretch', textAlign: 'right',
              ...(mono
                ? { ...fontStyle('400', true), fontSize: 13.5, lineHeight: 20 }
                : { ...fontStyle('400'), fontSize: 14, lineHeight: 21 }),
              color: theme.fg,
            }}>
            {text}
          </Text>
        )}
      </View>
    </View>
  );
}
