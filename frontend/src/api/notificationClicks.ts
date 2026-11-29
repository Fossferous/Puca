/**
 * What the last notification opened on this page was for
 * (api/conversationReads.ts, coming back to the window).
 *
 * A click on one of Púca's notifications brings the window up BEFORE it opens
 * what the notification was about: the desktop app's shell raises the window
 * and then tells the page which toast it was (toasts.rs `activated`), the web
 * app's push worker focuses the window and then posts the target
 * (public/sw.js `openTarget`), the page's own Notification focuses the window
 * and then opens the conversation, whose switch lands a render later
 * (desktopNotify.ts), and the Android app comes to the front and hears the
 * tap's target (mobileApp.ts). Coming back to the window reads the
 * conversation left open, so without this the one in front for that moment,
 * which nobody looked at, was counted as read and taken off the account's
 * other devices. Every door a click comes through notes it here, and the
 * reader asks.
 *
 * Only the last click is kept, with when it was: one clicked long before a
 * return says nothing about that return.
 */
import { type NotificationTarget, targetOfKey, targetOfNav } from './notifyGroups';

export interface NotificationClick extends NotificationTarget {
    /** When (Date.now() ms). */
    atMs: number;
}

let last: NotificationClick | null = null;

/** A notification clicked, named by its notification key (api/notifyGroups.ts:
 *  'dm:<id>', 'chan:<server>:<channel>', 'join:<server>', the task
 *  reminder's), or by nothing. */
export function noteNotificationClick(key: string | null | undefined): void {
    last = { ...targetOfKey(key), atMs: Date.now() };
}

/** A notification tapped, named by the navigation target it carries
 *  ('dm:<id>', 'channel:<server>:<channel>', 'server:<id>', 'friends', …): a
 *  push worker's, the Android app's, a launcher widget's. */
export function noteNotificationTap(nav: string | null | undefined): void {
    last = { ...targetOfNav(nav), atMs: Date.now() };
}

/** The last one, if any. */
export function lastNotificationClick(): NotificationClick | null {
    return last;
}

/** For tests: no click remembered. */
export function resetNotificationClicks(): void {
    last = null;
}
