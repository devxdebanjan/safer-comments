import { Devvit } from '@devvit/public-api';

// Helper to convert window string to ms
export function getOldPostWindowMs(windowStr: string): number {
  const daysMs = 24 * 60 * 60 * 1000;
  switch (windowStr) {
    case '15_days': return 15 * daysMs;
    case '30_days': return 30 * daysMs;
    case '3_months': return 90 * daysMs;
    case '6_months': return 180 * daysMs;
    case '1_year': return 365 * daysMs;
    default: return 30 * daysMs;
  }
}

// Modmail Helper
export async function sendModmail(postId: string, body: string, context: any, post: any) {
  const convId = await context.redis.get(`modmail_conv:${postId}`);
  if (convId) {
    try {
      await context.reddit.modMail.reply({
        conversationId: convId,
        body: body,
      });
      console.log(`[Modmail] Successfully replied to existing conversation ${convId} for post ${postId}`);
      return;
    } catch (e) {
      console.error('[Modmail] Failed to reply to existing modmail, creating new one.', e);
    }
  }

  try {
    const currentSubreddit = await context.reddit.getCurrentSubreddit();
    const subject = `SafeComments for ${post.title}`;
    const newConv = await context.reddit.modMail.createConversation({
      subredditName: currentSubreddit.name,
      subject: subject,
      body: body,
    });
    
    if (newConv && newConv.conversation?.id) {
      await context.redis.set(`modmail_conv:${postId}`, newConv.conversation.id);
      console.log(`[Modmail] Created new conversation ${newConv.conversation.id} for post ${postId}`);
    }
  } catch (error) {
    console.error(`[Modmail] Critical error creating modmail:`, error);
  }
}
