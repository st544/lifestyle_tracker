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
 * data has landed and opens the app, which computes the live score. That is
 * honest about what it knows, and it still solves the real problem — deciding
 * how hard to train before you train, rather than after.
 *
 * NATIVE: `expo-notifications` is a native module. It requires an EAS rebuild
 * before any of this works on the phone; in Expo Go on Android, scheduled local
 * notifications are unsupported entirely. All calls here fail soft.
 */

import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

/** Stable id so rescheduling replaces rather than stacking duplicates. */
const CHANNEL_ID = 'morning-readiness';

export const DEFAULT_NOTIFICATION_HOUR = 7;

/**
 * Ask for permission if we don't already have it. Returns whether we ended up
 * with it. Never throws — notifications are a nicety, not a dependency.
 */
export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;
    const asked = await Notifications.requestPermissionsAsync();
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
  try {
    // Always clear first — the trigger time may have changed, and a stale
    // schedule would otherwise keep firing alongside the new one.
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (!enabled) return false;

    const granted = await ensureNotificationPermission();
    if (!granted) return false;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Morning readiness',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: null,
        vibrationPattern: [0, 120],
      });
    }

    const safeHour = Number.isFinite(hour) ? Math.max(0, Math.min(23, Math.round(hour))) : DEFAULT_NOTIFICATION_HOUR;

    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Training readiness',
        body: 'Overnight HRV and sleep have synced — check your readiness before you plan today.',
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: safeHour,
        minute: 0,
      },
    });
    return true;
  } catch {
    // Expo Go on Android, denied permission, or no native module — all fine.
    return false;
  }
}

/** Cancel the reminder outright (used when the setting is turned off). */
export async function cancelMorningReadinessReminder(): Promise<void> {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch {
    /* no-op */
  }
}
