// The first real send's one-time push offer (design/mock intro.js offerPush): a bottom sheet with the agent's
// face, 「終わったら、通知しますか？」 and あとで / 通知を受け取る. Only an explicit 通知を受け取る → 許可 runs the
// existing real enablePush flow; nothing asks for OS permission or registers before that.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PrimaryButton, SecondaryButton } from '../../components';
import { SPRING_SHEET, useSpringPresence } from '../../components/motion';
import { pushEnabled } from '../../config/release';
import type { HermesClient } from '../../hermes/transport/client';
import { currentAccount } from '../../storage/account-data';
import { fontStyle, useTheme } from '../../theme';
import { useLockCovered } from '../lock/lock-store';
import { shouldShowFirstPushOffer } from './first-run-logic';
import {
  cancelFirstPushOffer, dismissFirstPushOffer, getFirstPushOfferSnapshot, showFirstPushOffer, skipFirstPushOffer,
  subscribeFirstPushOffer, type FirstPushOfferContext, type FirstPushOfferEntry,
} from './first-push-offer';
import { checkPushNow, enablePushNow } from './use-push';

export interface FirstPushOfferHostProps {
  client: HermesClient;
  notify?: (message: string) => void;
  renderFace?: (context: FirstPushOfferContext) => React.ReactNode;
}

/** Unsupported builds never mount the inner host, so no push native module is touched there. */
export function FirstPushOfferHost(props: FirstPushOfferHostProps) {
  if (!pushEnabled) return null;
  return <FirstPushOfferSheet {...props} />;
}

function FirstPushOfferSheet({ client, notify, renderFace }: FirstPushOfferHostProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { height, width, fontScale } = useWindowDimensions();
  const covered = useLockCovered();
  const coveredRef = useRef(covered);
  coveredRef.current = covered;
  const snap = useSyncExternalStore(subscribeFirstPushOffer, getFirstPushOfferSnapshot);
  const [step, setStep] = useState<'offer' | 'confirm'>('offer');
  const busy = useRef(false);
  const last = useRef<FirstPushOfferEntry | null>(null);
  if (snap.active) last.current = snap.active;
  const entry = snap.active ?? last.current;
  const visible = !!snap.active && !covered;
  const { mounted, progress } = useSpringPresence(visible, SPRING_SHEET);
  const shadeStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, progress.value)) }));
  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.max(0, 1 - Math.min(1, progress.value)) * height }],
  }));

  // A new offer starts on the offer step and closes the keyboard so the sheet has room.
  const activeId = snap.active?.id;
  useEffect(() => {
    if (activeId === undefined) return;
    setStep('offer');
    Keyboard.dismiss();
  }, [activeId]);

  // Locking covers the app: drop the pending check and any open sheet, never show it after unlock.
  useEffect(() => {
    if (!covered) return;
    cancelFirstPushOffer();
    last.current = null;
    setStep('offer');
  }, [covered]);

  // After a real send claims the flag, check "already on" with the existing push service before showing.
  const requestId = snap.request?.id;
  useEffect(() => {
    const req = snap.request;
    if (!req) return;
    const owner = currentAccount();
    if (req.epoch !== owner.epoch || owner.demo || coveredRef.current) {
      skipFirstPushOffer(req.id);
      return;
    }
    let cancelled = false;
    void (async () => {
      const status = await checkPushNow(client);
      if (cancelled) return;
      const now = currentAccount();
      const show = shouldShowFirstPushOffer({
        status,
        locked: coveredRef.current,
        demo: now.demo,
        sameAccount: req.epoch === now.epoch,
        pushSupported: pushEnabled,
      });
      if (show) showFirstPushOffer(req.id);
      else skipFirstPushOffer(req.id);
    })();
    return () => { cancelled = true; };
  }, [requestId, client]);

  const close = () => {
    dismissFirstPushOffer();
  };

  const say = (message: string) => {
    AccessibilityInfo.announceForAccessibility(message);
    notify?.(message);
  };

  const allow = async () => {
    if (busy.current || coveredRef.current || !entry || getFirstPushOfferSnapshot().active !== entry
        || entry.epoch !== currentAccount().epoch) return;
    busy.current = true;
    const owner = currentAccount();
    dismissFirstPushOffer();
    try {
      const status = await enablePushNow(client);
      if (owner !== currentAccount()) return;
      if (status?.phase === 'ok') say('通知をオンにしました');
      else if (status?.phase === 'perm') say('通知は許可されませんでした');
      else say('通知を設定できませんでした');
    } catch {
      if (owner === currentAccount()) say('通知を設定できませんでした');
    } finally {
      busy.current = false;
    }
  };

  if (covered || !mounted || !entry) return null;

  const offer = step === 'offer';
  const face = offer ? renderFace?.(entry.context) : null;
  const stackActions = width < 340 || fontScale > 1.3;
  const secondaryStyle = stackActions
    ? { flex: 0, alignSelf: 'stretch' as const, height: 52, borderRadius: 26 }
    : { flex: 0, height: 52, borderRadius: 26, paddingHorizontal: 22 };
  const primaryStyle = stackActions
    ? { flex: 0, alignSelf: 'stretch' as const, height: 52, borderRadius: 26 }
    : { flex: 1, height: 52, borderRadius: 26 };

  return (
    <Modal transparent visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={close}>
      <View style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, shadeStyle]}>
          <Pressable accessibilityRole="button" accessibilityLabel="閉じる" onPress={close}
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          style={[{
            position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '82%',
            borderTopLeftRadius: 34, borderTopRightRadius: 34, backgroundColor: theme.surface, boxShadow: theme.elev2,
            paddingTop: 10,
          }, sheetStyle]}
        >
          <View pointerEvents="none" style={{
            alignSelf: 'center', width: 44, height: 5, borderRadius: 2.5, backgroundColor: theme.fg, opacity: 0.22,
          }} />
          <ScrollView showsVerticalScrollIndicator={false} bounces={false}
            contentContainerStyle={{ paddingTop: 20, paddingHorizontal: 22, paddingBottom: 28 + insets.bottom }}>
            {offer ? (
              <>
                {face ? <View style={{ alignItems: 'center', marginTop: -4, marginBottom: 8 }}>{face}</View> : null}
                <Text accessibilityRole="header" accessibilityLiveRegion="polite"
                  style={{ ...fontStyle('700'), fontSize: 23, lineHeight: 31, letterSpacing: -0.23, color: theme.fg }}>
                  終わったら、通知しますか？
                </Text>
                <Text style={{ marginTop: 8, ...fontStyle('400'), fontSize: 16, lineHeight: 28, color: theme.fg }}>
                  アプリを閉じても、作業は PC で続きます。返信が届いたときと、許可が必要なときにお知らせします。
                </Text>
                <View style={{ flexDirection: stackActions ? 'column' : 'row', gap: 8, marginTop: 18, alignItems: 'stretch' }}>
                  <SecondaryButton label="あとで" onPress={close} style={secondaryStyle} />
                  <PrimaryButton label="通知を受け取る" onPress={() => setStep('confirm')} style={primaryStyle} />
                </View>
                <Text style={{ marginTop: 10, ...fontStyle('400'), fontSize: 14, lineHeight: 24, color: theme.fg2 }}>
                  通知は、Hermate のリレーと Google を経由して届きます。設定でいつでも変更できます。
                </Text>
              </>
            ) : (
              <>
                <Text accessibilityRole="header" accessibilityLiveRegion="polite"
                  style={{ ...fontStyle('700'), fontSize: 23, lineHeight: 31, letterSpacing: -0.23, color: theme.fg }}>
                  Hermate に通知の送信を許可しますか？
                </Text>
                <Text style={{ marginTop: 8, ...fontStyle('400'), fontSize: 16, lineHeight: 28, color: theme.fg }}>
                  ここで、端末の確認画面が開きます。
                </Text>
                <View style={{ flexDirection: stackActions ? 'column' : 'row', gap: 8, marginTop: 18, alignItems: 'stretch' }}>
                  <SecondaryButton label="許可しない" onPress={close} style={secondaryStyle} />
                  <PrimaryButton label="許可" onPress={() => void allow()} style={primaryStyle} />
                </View>
              </>
            )}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}
