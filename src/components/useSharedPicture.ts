import { useEffect, useState } from 'react';
import { Skia, type SkPicture } from '@shopify/react-native-skia';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

function emptyPicture() {
  const recorder = Skia.PictureRecorder();
  recorder.beginRecording();
  const picture = recorder.finishRecordingAsPicture();
  if (typeof recorder?.dispose === 'function') recorder.dispose();
  return picture;
}

function dispose(picture: SkPicture) {
  if (typeof picture?.dispose === 'function') picture.dispose();
}

// The SV write is queued on UI, not synchronous. Fence it on that same queue,
// then give the Skia mapper two UI frames. Dispose back on the recording thread.
function afterDraw(done: () => void) {
  'worklet';
  requestAnimationFrame(() => requestAnimationFrame(() => scheduleOnRN(done)));
}

export function useSharedPicture() {
  const [initial] = useState(emptyPicture);
  const pictureSV = useSharedValue<SkPicture>(initial);
  const [queue] = useState(() => {
    let current = initial;
    let pending: { picture: SkPicture; onPublish?: () => void } | null = null;
    let retired: SkPicture[] = [];
    let waiting = false;
    let live = true;
    let generation = 0;

    function flush() {
      if (waiting || !retired.length) return;
      waiting = true;
      const batch = retired;
      retired = [];
      scheduleOnUI(afterDraw, () => {
        batch.forEach(dispose);
        waiting = false;
        flush();
        if (live && pending) {
          const latest = pending;
          pending = null;
          publish(latest.picture, latest.onPublish);
        }
      });
    }

    function canPublish() { return live && retired.length < 3; }

    function discardPending() {
      if (pending) dispose(pending.picture);
      pending = null;
    }

    function publish(next: SkPicture, onPublish?: () => void) {
      if (!live) return dispose(next);
      // Bound the backlog even if the UI stalls. Only an unpublished frame
      // may be dropped immediately; keep the last one for a stopped scene.
      if (!canPublish()) {
        discardPending();
        pending = { picture: next, onPublish };
        return;
      }
      pictureSV.set(next);
      retired.push(current);
      current = next;
      flush();
      onPublish?.();
    }

    function mount() {
      const token = ++generation;
      live = true;
      return () => {
        live = false;
        scheduleOnUI(afterDraw, () => {
          if (generation !== token) return; // Strict Mode effect replay
          discardPending();
          dispose(current);
        });
      };
    }
    return { mount, publish, canPublish, discardPending };
  });
  useEffect(queue.mount, [queue]);
  return { pictureSV, publish: queue.publish, canPublish: queue.canPublish, discardPending: queue.discardPending };
}
