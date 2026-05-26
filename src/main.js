import { Devvit } from '@devvit/public-api';
Devvit.configure({
    redditAPI: true,
    redis: true,
});
// App settings
Devvit.addSettings([
    {
        type: 'select',
        name: 'old_post_window',
        label: 'Old Post Window',
        options: [
            { label: '15 Days', value: '15_days' },
            { label: '30 Days', value: '30_days' },
            { label: '3 Months', value: '3_months' },
            { label: '6 Months', value: '6_months' },
            { label: '1 Year', value: '1_year' },
        ],
        defaultValue: ['30_days'],
    },
    {
        type: 'number',
        name: 'old_post_comment_threshold',
        label: 'Old Post Comment Threshold',
        defaultValue: 1,
    },
    {
        type: 'select',
        name: 'old_post_action',
        label: 'Old Post Action',
        options: [
            { label: 'Modmail', value: 'modmail' },
            { label: 'Modqueue', value: 'modqueue' },
        ],
        defaultValue: ['modmail'],
    },
]);
// Helper to convert window string to ms
function getOldPostWindowMs(windowStr) {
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
// Config form
const notifierForm = Devvit.createForm({
    title: 'Set Post Comment Notifier',
    fields: [
        {
            name: 'onCommentNumber',
            label: 'Threshold Count of Comments',
            type: 'number',
            required: true,
        },
        {
            name: 'withinTime',
            label: 'Rolling Time Window in Minutes (0 for infinity)',
            type: 'number',
            required: true,
        },
    ],
}, async (event, context) => {
    console.log(`[Form] Form submitted with values:`, event.values);
    const threshold = Number(event.values.onCommentNumber);
    const withinTimeMinutes = Number(event.values.withinTime);
    if (isNaN(threshold) || threshold < 1) {
        context.ui.showToast('Threshold must be at least 1.');
        return;
    }
    const windowMs = isNaN(withinTimeMinutes) ? 0 : withinTimeMinutes * 60 * 1000;
    const postId = context.postId;
    await context.redis.hSet(`config:${postId}`, {
        threshold: threshold.toString(),
        window_ms: windowMs.toString(),
        triggered: 'false',
    });
    context.ui.showToast('Comment Notifier successfully configured for this post!');
});
// Menu item
Devvit.addMenuItem({
    location: 'post',
    label: 'Configure Comment Notifier',
    forUserType: 'moderator',
    onPress: async (event, context) => {
        context.ui.showForm(notifierForm);
    },
});
// Menu item to check current configuration
Devvit.addMenuItem({
    location: 'post',
    label: 'View Notifier Status',
    forUserType: 'moderator', // Ensures only mods see this
    onPress: async (event, context) => {
        const postId = context.postId;
        // Fetch the config from Redis
        const config = await context.redis.hGetAll(`config:${postId}`);
        // Check if it exists
        if (!config || Object.keys(config).length === 0) {
            context.ui.showToast('No active notifier configured for this post.');
            return;
        }
        // Convert window_ms back to minutes for readability
        const windowMinutes = Number(config.window_ms) / (60 * 1000);
        const windowText = windowMinutes === 0 ? 'Infinity (Static)' : `${windowMinutes} mins`;
        // Display the current settings
        context.ui.showToast(`Status: ${config.triggered === 'true' ? 'Triggered' : 'Active'} | Threshold: ${config.threshold} | Window: ${windowText}`);
    },
});
// ModAction listener for early clear
Devvit.addTrigger({
    event: 'ModAction',
    onEvent: async (event, context) => {
        if (event.action === 'approvecomment' || event.action === 'approve') {
            let postId = '';
            if (event.targetPost?.id) {
                postId = event.targetPost.id;
            }
            else if (event.targetComment?.postId) {
                postId = event.targetComment.postId;
            }
            if (postId) {
                await context.redis.del(`dead_lock:${postId}`);
                await context.redis.del(`dead_count:${postId}`);
            }
        }
    },
});
Devvit.addTrigger({
    event: 'CommentSubmit',
    onEvent: async (event, context) => {
        console.log(`[CommentSubmit] Raw event fired. Comment: ${event.comment?.id}, Post: ${event.post?.id}`);
        if (!event.comment || !event.post) {
            console.log(`[CommentSubmit] Missing comment or post object. Aborting.`);
            return;
        }
        const postId = event.post.id;
        const commentId = event.comment.id;
        console.log(`[CommentSubmit] Triggered for comment ${commentId} on post ${postId}`);
        // 1. Fetch Post Context
        const post = await context.reddit.getPostById(postId);
        // 2. Calculate Post Age
        const postAgeMs = Date.now() - post.createdAt.getTime();
        const settings = await context.settings.getAll();
        const oldPostWindowSetting = settings.old_post_window?.[0] || '30_days';
        const oldPostWindowMs = getOldPostWindowMs(oldPostWindowSetting);
        // 3. Evaluate Mode
        if (postAgeMs > oldPostWindowMs) {
            // Dead Post Rescue Logic
            await context.redis.del(`config:${postId}`);
            const lockExists = await context.redis.get(`dead_lock:${postId}`);
            if (lockExists)
                return;
            const currentDeadCount = await context.redis.incrBy(`dead_count:${postId}`, 1);
            const threshold = Number(settings.old_post_comment_threshold) || 1;
            if (currentDeadCount >= threshold) {
                await context.redis.set(`dead_lock:${postId}`, 'locked', { expiration: new Date(Date.now() + 24 * 60 * 60 * 1000) });
                await context.redis.del(`dead_count:${postId}`); // Reset counter for the next wave
                const action = settings.old_post_action?.[0] || 'modmail';
                if (action === 'modqueue') {
                    await context.reddit.remove(commentId, false);
                }
                else {
                    // modmail
                    const messageBody = `A dead post has received comments exceeding the threshold.\n\nPost: https://reddit.com${post.permalink}`;
                    await sendModmail(postId, messageBody, context);
                }
            }
        }
        else {
            // Variable Notifier Logic
            const config = await context.redis.hGetAll(`config:${postId}`);
            if (!config || Object.keys(config).length === 0 || config.triggered === 'true')
                return;
            const threshold = Number(config.threshold);
            const windowMs = Number(config.window_ms);
            if (windowMs > 0) {
                // Dynamic Velocity
                const lockExists = await context.redis.get(`velocity_lock:${postId}`);
                if (lockExists)
                    return;
                await context.redis.zAdd(`velocity:${postId}`, { score: Date.now(), member: commentId });
                await context.redis.zRemRangeByScore(`velocity:${postId}`, 0, Date.now() - windowMs);
                const count = await context.redis.zCard(`velocity:${postId}`);
                if (count >= threshold) {
                    await context.redis.set(`velocity_lock:${postId}`, 'locked', { expiration: new Date(Date.now() + windowMs) });
                    const messageBody = `Velocity threshold reached for post!\n\nPost: https://reddit.com${post.permalink}`;
                    await sendModmail(postId, messageBody, context);
                }
            }
            else {
                // Static Threshold
                if (post.numberOfComments >= threshold) {
                    await context.redis.hSet(`config:${postId}`, { triggered: 'true' });
                    const messageBody = `Static threshold reached for post!\n\nPost: https://reddit.com${post.permalink}`;
                    await sendModmail(postId, messageBody, context);
                }
            }
        }
    },
});
async function sendModmail(postId, body, context) {
    console.log(`[Modmail] Attempting to send modmail for post ${postId}`);
    const convId = await context.redis.get(`modmail_conv:${postId}`);
    if (convId) {
        console.log(`[Modmail] Replying to existing conversation: ${convId}`);
        try {
            await context.reddit.modMail.reply({
                conversationId: convId,
                body: body,
            });
            return;
        }
        catch (e) {
            console.error('[Modmail] Failed to reply to existing modmail, creating new one.', e);
        }
    }
    try {
        const currentSubreddit = await context.reddit.getCurrentSubreddit();
        console.log(`[Modmail] Creating new conversation in subreddit: ${currentSubreddit.name}`);
        const newConv = await context.reddit.modMail.createConversation({
            subredditName: currentSubreddit.name,
            subject: 'SaferCommentsModmail',
            body: body,
            //to: currentSubreddit.name,
        });
        if (newConv && newConv.conversation?.id) {
            console.log(`[Modmail] Successfully created conversation: ${newConv.conversation.id}`);
            await context.redis.set(`modmail_conv:${postId}`, newConv.conversation.id);
        }
        else {
            console.log(`[Modmail] Conversation created but no ID returned?`);
        }
    }
    catch (error) {
        console.error(`[Modmail] Critical error creating modmail:`, error);
    }
}
export default Devvit;
