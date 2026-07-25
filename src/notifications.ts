/**
 * Morning readiness reminder — a single repeating local notification.
 *
 * WHY A LOCAL NOTIFICATION AND NOT A COMPUTED ONE. Readiness depends on last
 * night's HRV and sleep, which intervals.icu only publishes a few minutes after
 * the watch syncs. A scheduled local notification is fired by the OS with a
 * fixed payload — there is no code running at 07:00 to fetch that data and put
 * today's actual score in the text. Doing that properly would need a background
 * fetch task (and on Android, a foreground service or push), which is a much
 * larger change and a battery cost.
 *
 * So the notification is a PROMPT, not a report: it tells you the overnight
 * data has landed and opens the app, which computes the live score.
 *
 * ⚠️ NEVER import `expo-notifications` at module scope.
 *
 * It is a NATIVE module, and merely importing it initialises native bindings —
 * including ExpoPushTokenManager, which this app never uses. On any build that
 * doesn't contain the native code (the current preview/dev builds, and Expo Go)
 * that import throws while the bundle is still loading, which takes the WHOLE
 * APP down with "Cannot find native module ExpoPushTokenManager" before a
 * single screen renders. A try/catch around the call sites does not help,
 * because the failure happens at import time, not call time.
 *
 * Hence `loadNotifications()` below: require it lazily, inside a try/catch, and
 * treat "not available" as a normal outcome. Everything here is a no-op until
 * an EAS rebuild actually ships the native module.
 */

import { Platform } from 'react-native';

/** Stable id so rescheduling replaces rather than stacking duplicates. */
const CHANNEL_ID = 'morning-readiness';

export const DEFAULT_NOTIFICATION_HOUR = 7;

/** Cached module handle: `undefined` = not tried yet, `null` = unavailable. */
let cached: any | null | undefined;

/**
 * Lazily resolve expo-notifications. Returns null when the native module isn't
 * in this build — the normal case until the next EAS rebuild.
 */
function loadNotifications(): any | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-notifications');
    // Touch a native-backed export so a broken binding surfaces HERE, inside
    // the try, rather than later at an arbitrary call site.
    void mod.getPermissionsAsync;
    cached = mod;
  } catch {
    cached = null;
  }
  return cached;
}

/** Whether reminders can actually be scheduled on this build. */
export function notificationsAvailable(): boolean {
  return loadNotifications() != null;
}

/**
 * Ask for permission if we don't already have it. Returns whether we ended up
 * with it. Never throws — notifications are a nicety, not a dependency.
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;
  try {
    const current = await N.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    const asked = await N.requestPermissionsAsync();
    return asked.granted;
  } catch {
    return false;
  }
}

/**
 * Schedule (or reschedule) the daily reminder at `hour` local time, cancelling
 * any previous one first. Passing `enabled: false` just cancels.
 *
 * Returns true when a notification is now scheduled.
 */
export async function syncMorningReadinessReminder(
  enabled: boolean,
  hour: number = DEFAULT_NOTIFICATION_HOUR,
): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;
  try {
    // Always clear first — the trigger time may have changed, and a stale
    // schedule would otherwise keep firing alongside the new one.
    await N.cancelAllScheduledNotificationsAsync();
    if (!enabled) return false;

    const granted = await ensureNotificationPermission();
    if (!granted) return false;

    if (Platform.OS === 'android') {
      await N.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Morning readiness',
        importance: N.AndroidImportance?.DEFAULT ?? 3,
        vibrationPattern: [0, 120],
      });
    }

    const safeHour = Number.isFinite(hour)
      ? Math.max(0, Math.min(23, Math.round(hour)))
      : DEFAULT_NOTIFICATION_HOUR;

    await N.scheduleNotificationAsync({
      content: {
        title: 'Training readiness',
        body: 'Overnight HRV and sleep have synced — check your readiness before you plan today.',
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
      trigger: {
        type: N.SchedulableTriggerInputTypes?.DAILY ?? 'daily',
        hour: safeHour,
        minute: 0,
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** Cancel the reminder outright (used when the setting is turned off). */
export async function cancelMorningReadinessReminder(): Promise<void> {
  const N = loadNotifications();
  if (!N) return;
  try {
    await N.cancelAllScheduledNotificationsAsync();
  } catch {
    /* no-op */
  }
}
