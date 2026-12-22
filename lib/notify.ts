import webpush from 'web-push';
import { db } from './db';

export type Notice = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
};

export type NotifyChannel = 'web_push' | 'email' | 'telegram';

export type StoredPushSubscription = {
  endpoint: string;
  subscription: webpush.PushSubscription;
};

export type NotifyOptions = {
  notificationType?: 'reminder' | 'daily_briefing' | 'date_change' | 'test';
  dedupeKey?: string | null;
  opportunityId?: string | null;
  preloadedSubs?: StoredPushSubscription[];
  sentDedupeKeys?: Set<string>;
};

export type ChannelResult = {
  channel: NotifyChannel;
  ok: boolean;
  skipped?: boolean;
  detail?: string;
};

function sanitizeDetail(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[redacted]')
    .slice(0, 180);
}

async function isChannelAlreadySent(
  channelDedupeKey: string | null,
  sentDedupeKeys?: Set<string>
): Promise<boolean> {
  if (!channelDedupeKey) return false;
  if (sentDedupeKeys) return sentDedupeKeys.has(channelDedupeKey);
  try {
    const { data } = await db()
      .from('notification_logs')
      .select('id, status')
      .eq('dedupe_key', channelDedupeKey)
      .maybeSingle();
    return data?.status === 'sent';
  } catch {
    return false;
  }
}

async function recordNotificationLog(entry: {
  notificationType: 'reminder' | 'daily_briefing' | 'date_change' | 'test';
  dedupeKey: string | null;
  opportunityId: string | null;
  channel: NotifyChannel;
  title: string;
  body: string;
  status: 'sent' | 'failed' | 'skipped';
  detail: string;
}) {
  try {
    const client = db();
    const row = {
      notification_type: entry.notificationType,
      dedupe_key: entry.dedupeKey,
      opportunity_id: entry.opportunityId,
      channel: entry.channel,
      title: entry.title.slice(0, 200),
      body: entry.body.slice(0, 800),
      status: entry.status,
      detail: sanitizeDetail(entry.detail),
      sent_at: new Date().toISOString(),
    };

    if (entry.dedupeKey) {
      await client.from('notification_logs').upsert(row, { onConflict: 'dedupe_key' });
    } else {
      await client.from('notification_logs').insert(row);
    }
  } catch {
    // Logging failures must never prevent delivering notifications on remaining channels
  }
}

export async function sendNotice(notice: Notice, options: NotifyOptions = {}): Promise<ChannelResult[]> {
  const results: ChannelResult[] = [];
  const client = db();
  const notificationType = options.notificationType || 'test';
  const opportunityId = options.opportunityId || null;
  const targetUrl = notice.url || '/';
  const baseUrl = (process.env.APP_BASE_URL || '').replace(/\/$/, '');

  // 1. Web Push notifications (all registered phone/browser endpoints)
  if (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    const channelKey = options.dedupeKey ? `${options.dedupeKey}::web_push` : null;
    if (await isChannelAlreadySent(channelKey, options.sentDedupeKeys)) {
      results.push({ channel: 'web_push', ok: true, skipped: true, detail: 'Already delivered (deduplicated)' });
    } else {
      try {
        webpush.setVapidDetails(
          process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
          process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
          process.env.VAPID_PRIVATE_KEY
        );

        let subs = options.preloadedSubs;
        if (!subs) {
          const { data, error: subErr } = await client
            .from('push_subscriptions')
            .select('endpoint, subscription');
          if (subErr) throw subErr;
          subs = (data || []) as StoredPushSubscription[];
        }

        if (!subs.length) {
          const detail = 'No phone or browser has subscribed yet.';
          results.push({ channel: 'web_push', ok: false, detail });
          await recordNotificationLog({
            notificationType,
            dedupeKey: channelKey,
            opportunityId,
            channel: 'web_push',
            title: notice.title,
            body: notice.body,
            status: 'failed',
            detail,
          });
        } else {
          let sentCount = 0;
          const failDetails: string[] = [];
          for (const sub of subs) {
            try {
              await webpush.sendNotification(
                sub.subscription,
                JSON.stringify({
                  title: notice.title,
                  body: notice.body,
                  url: targetUrl,
                  tag: notice.tag || 'opportunityos',
                })
              );
              sentCount++;
            } catch (error) {
              const status = (error as { statusCode?: number }).statusCode;
              if (status === 404 || status === 410) {
                await client.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
              }
              failDetails.push(sanitizeDetail(String(error)));
            }
          }

          const ok = sentCount > 0;
          const detail = ok
            ? `Delivered to ${sentCount}/${subs.length} subscribed device(s)`
            : failDetails.join('; ') || 'Push delivery failed';
          results.push({ channel: 'web_push', ok, detail });
          await recordNotificationLog({
            notificationType,
            dedupeKey: channelKey,
            opportunityId,
            channel: 'web_push',
            title: notice.title,
            body: notice.body,
            status: ok ? 'sent' : 'failed',
            detail,
          });
        }
      } catch (error) {
        const detail = sanitizeDetail(String(error));
        results.push({ channel: 'web_push', ok: false, detail });
        await recordNotificationLog({
          notificationType,
          dedupeKey: channelKey,
          opportunityId,
          channel: 'web_push',
          title: notice.title,
          body: notice.body,
          status: 'failed',
          detail,
        });
      }
    }
  }

  // 2. Email via Resend (isolated failure boundary)
  if (process.env.RESEND_API_KEY && process.env.NOTIFICATION_EMAIL_TO && process.env.NOTIFICATION_EMAIL_FROM) {
    const channelKey = options.dedupeKey ? `${options.dedupeKey}::email` : null;
    if (await isChannelAlreadySent(channelKey, options.sentDedupeKeys)) {
      results.push({ channel: 'email', ok: true, skipped: true, detail: 'Already delivered (deduplicated)' });
    } else {
      try {
        const openLink = baseUrl ? `${baseUrl}${targetUrl}` : targetUrl;
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: process.env.NOTIFICATION_EMAIL_FROM,
            to: [process.env.NOTIFICATION_EMAIL_TO],
            subject: notice.title,
            text: `${notice.body}\n\nOpen OpportunityOS: ${openLink}`,
          }),
        });
        const detail = response.ok ? 'sent' : sanitizeDetail(await response.text());
        results.push({ channel: 'email', ok: response.ok, detail });
        await recordNotificationLog({
          notificationType,
          dedupeKey: channelKey,
          opportunityId,
          channel: 'email',
          title: notice.title,
          body: notice.body,
          status: response.ok ? 'sent' : 'failed',
          detail,
        });
      } catch (error) {
        const detail = sanitizeDetail(String(error));
        results.push({ channel: 'email', ok: false, detail });
        await recordNotificationLog({
          notificationType,
          dedupeKey: channelKey,
          opportunityId,
          channel: 'email',
          title: notice.title,
          body: notice.body,
          status: 'failed',
          detail,
        });
      }
    }
  }

  // 3. Telegram Bot (isolated failure boundary)
  if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) {
    const channelKey = options.dedupeKey ? `${options.dedupeKey}::telegram` : null;
    if (await isChannelAlreadySent(channelKey, options.sentDedupeKeys)) {
      results.push({ channel: 'telegram', ok: true, skipped: true, detail: 'Already delivered (deduplicated)' });
    } else {
      try {
        const openLink = baseUrl ? `${baseUrl}${targetUrl}` : '';
        const text = openLink ? `${notice.title}\n\n${notice.body}\n\n${openLink}` : `${notice.title}\n\n${notice.body}`;
        const response = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: process.env.TELEGRAM_CHAT_ID,
            text,
            disable_web_page_preview: true,
          }),
        });
        const detail = response.ok ? 'sent' : sanitizeDetail(await response.text());
        results.push({ channel: 'telegram', ok: response.ok, detail });
        await recordNotificationLog({
          notificationType,
          dedupeKey: channelKey,
          opportunityId,
          channel: 'telegram',
          title: notice.title,
          body: notice.body,
          status: response.ok ? 'sent' : 'failed',
          detail,
        });
      } catch (error) {
        const detail = sanitizeDetail(String(error));
        results.push({ channel: 'telegram', ok: false, detail });
        await recordNotificationLog({
          notificationType,
          dedupeKey: channelKey,
          opportunityId,
          channel: 'telegram',
          title: notice.title,
          body: notice.body,
          status: 'failed',
          detail,
        });
      }
    }
  }

  return results;
}
