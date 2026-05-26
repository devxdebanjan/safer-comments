import { Devvit } from '@devvit/public-api';
Devvit.configure({
    redditAPI: true,
    redis: true,
});
// 1. App settings (Global Defaults)
Devvit.addSettings([
    {
        type: 'string',
        name: 'default_static_thresholds',
        label: 'Default Static Thresholds (comma-separated)',
        defaultValue: '20, 50, 100',
    },
    {
        type: 'number',
        name: 'default_velocity_threshold',
        label: 'Default Velocity Threshold (comments)',
        defaultValue: 10,
    },
    {
        type: 'number',
        name: 'default_velocity_window',
        label: 'Default Velocity Window (minutes)',
        defaultValue: 60,
    },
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
        type: 'number',
        name: 'global_cooldown_hours',
        label: 'Global Cooldown Period (Hours)',
        defaultValue: 24,
    },
    {
        type: 'select',
        name: 'global_status_static',
        label: 'Static Notifier Status (Global)',
        options: [
            { label: 'Enabled', value: 'enabled' },
            { label: 'Disabled', value: 'disabled' },
        ],
        defaultValue: ['enabled'],
    },
    {
        type: 'select',
        name: 'global_status_velocity',
        label: 'Velocity Notifier Status (Global)',
        options: [
            { label: 'Enabled', value: 'enabled' },
            { label: 'Disabled', value: 'disabled' },
        ],
        defaultValue: ['enabled'],
    },
    {
        type: 'select',
        name: 'global_status_old_post',
        label: 'Old Post Notifier Status (Global)',
        options: [
            { label: 'Enabled', value: 'enabled' },
            { label: 'Disabled', value: 'disabled' },
        ],
        defaultValue: ['enabled'],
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
// 2. Dynamic Post-Level Configuration Form
const notifierForm = Devvit.createForm((data) => {
    return {
        title: 'Configure Post Notifier',
        fields: [
            {
                name: 'staticThresholds',
                label: 'Static Thresholds (comma-separated)',
                type: 'string',
                required: true,
                defaultValue: data.staticStr,
            },
            {
                name: 'velocityThreshold',
                label: 'Velocity Threshold (comments)',
                type: 'number',
                required: true,
                defaultValue: data.velocityThreshold,
            },
            {
                name: 'velocityWindow',
                label: 'Velocity Window (minutes)',
                type: 'number',
                required: true,
                defaultValue: data.velocityWindow,
            },
        ],
    };
}, async (event, context) => {
    const staticInput = event.values.staticThresholds || '';
    const staticArr = staticInput.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !isNaN(n));
    if (staticArr.length === 0) {
        context.ui.showToast('Invalid Static Thresholds format. Use numbers separated by commas.');
        return;
    }
    staticArr.sort((a, b) => a - b); // Ensure ascending order
    const velThresh = Number(event.values.velocityThreshold);
    const velWinMin = Number(event.values.velocityWindow);
    if (isNaN(velThresh) || isNaN(velWinMin) || velThresh < 1 || velWinMin < 1) {
        context.ui.showToast('Velocity threshold and window must be valid numbers greater than 0.');
        return;
    }
    const postId = context.postId;
    // Save custom configuration and ensure untrack flags are reset if manually re-configured
    await context.redis.hSet(`config:${postId}`, {
        static_thresholds: staticArr.join(','),
        static_stage: '0',
        static_untracked: 'false',
        velocity_threshold: velThresh.toString(),
        velocity_window_ms: (velWinMin * 60 * 1000).toString(),
        velocity_untracked: 'false',
    });
    context.ui.showToast('Custom Notifier configuration applied to this post!');
});
const untrackForm = Devvit.createForm({
    title: 'Untrack Notifiers on Post',
    fields: [
        {
            name: 'untrackType',
            label: 'Select the notifier to stop tracking',
            type: 'select',
            options: [
                { label: 'Static Notifier', value: 'static' },
                { label: 'Velocity Notifier', value: 'velocity' },
                { label: 'Old Post Notifier', value: 'old_post' },
                { label: 'All Notifiers', value: 'all' },
            ],
            required: true,
        },
    ],
}, async (event, context) => {
    const postId = context.postId;
    const selection = event.values.untrackType;
    const type = selection[0];
    if (type === 'static' || type === 'all')
        await context.redis.hSet(`config:${postId}`, { static_untracked: 'true' });
    if (type === 'velocity' || type === 'all')
        await context.redis.hSet(`config:${postId}`, { velocity_untracked: 'true' });
    if (type === 'old_post' || type === 'all')
        await context.redis.hSet(`config:${postId}`, { old_post_untracked: 'true' });
    context.ui.showToast(`Successfully untracked: ${type.replace('_', ' ')}`);
});
// 3. UI Menus
Devvit.addMenuItem({
    location: 'post',
    label: 'Configure Comment Notifier',
    forUserType: 'moderator',
    onPress: async (event, context) => {
        const postId = context.postId;
        const config = await context.redis.hGetAll(`config:${postId}`);
        const settings = await context.settings.getAll();
        // Pull custom config OR fall back to global settings to pre-populate form
        const currentStatic = config.static_thresholds || settings.default_static_thresholds || '20, 50, 100';
        const currentVelThresh = config.velocity_threshold ? Number(config.velocity_threshold) : settings.default_velocity_threshold || 10;
        const currentVelWinMs = config.velocity_window_ms ? Number(config.velocity_window_ms) : (settings.default_velocity_window || 60) * 60000;
        context.ui.showForm(notifierForm, {
            staticStr: currentStatic,
            velocityThreshold: currentVelThresh,
            velocityWindow: currentVelWinMs / 60000,
        });
    },
});
Devvit.addMenuItem({
    location: 'post',
    label: 'View Notifier Status',
    forUserType: 'moderator',
    onPress: async (event, context) => {
        const postId = context.postId;
        const config = await context.redis.hGetAll(`config:${postId}`);
        const settings = await context.settings.getAll();
        const staticStr = config.static_thresholds || settings.default_static_thresholds || '20, 50, 100';
        const staticStage = config.static_stage || '0';
        const staticStatus = config.static_untracked === 'true' ? 'Untracked' : `Stage ${staticStage} (${staticStr})`;
        const velThresh = config.velocity_threshold || settings.default_velocity_threshold;
        const velWinMs = config.velocity_window_ms ? Number(config.velocity_window_ms) : (settings.default_velocity_window * 60000);
        const velStatus = config.velocity_untracked === 'true' ? 'Untracked' : `${velThresh} cmds / ${velWinMs / 60000} mins`;
        const oldPostStatus = config.old_post_untracked === 'true' ? 'Untracked' : 'Active';
        context.ui.showToast(`Static: ${staticStatus} | Vel: ${velStatus} | Old Post: ${oldPostStatus}`);
    },
});
Devvit.addMenuItem({
    location: 'post',
    label: 'Start Monitoring Again',
    forUserType: 'moderator',
    onPress: async (event, context) => {
        const postId = context.postId;
        await context.redis.del(`velocity_lock:${postId}`);
        await context.redis.del(`dead_lock:${postId}`);
        await context.redis.del(`dead_count:${postId}`);
        await context.redis.del(`velocity:${postId}`);
        context.ui.showToast('All cooldown locks and counters cleared. Monitoring restarted.');
    },
});
Devvit.addMenuItem({
    location: 'post',
    label: 'Untrack Notifications',
    forUserType: 'moderator',
    onPress: async (event, context) => {
        context.ui.showForm(untrackForm);
    },
});
// 4. Core Core Trigger Event
Devvit.addTrigger({
    event: 'CommentSubmit',
    onEvent: async (event, context) => {
        if (!event.comment || !event.post)
            return;
        const postId = event.post.id;
        const commentId = event.comment.id;
        const post = await context.reddit.getPostById(postId);
        const postAgeMs = Date.now() - post.createdAt.getTime();
        const settings = await context.settings.getAll();
        const config = await context.redis.hGetAll(`config:${postId}`);
        const oldPostWindowSetting = settings.old_post_window?.[0] || '30_days';
        const oldPostWindowMs = getOldPostWindowMs(oldPostWindowSetting);
        const cooldownHours = Number(settings.global_cooldown_hours ?? 24);
        const safeCooldownHours = Math.max(0, Math.min(24, isNaN(cooldownHours) ? 24 : cooldownHours));
        const cooldownMs = safeCooldownHours * 60 * 60 * 1000;
        // Phase 1: Old Post Evaluation
        if (postAgeMs > oldPostWindowMs) {
            if (settings.global_status_old_post?.[0] === 'disabled' || config.old_post_untracked === 'true')
                return; // Exit if untracked
            const lockExists = await context.redis.get(`dead_lock:${postId}`);
            if (lockExists)
                return;
            const currentDeadCount = await context.redis.incrBy(`dead_count:${postId}`, 1);
            const threshold = Number(settings.old_post_comment_threshold) || 1;
            if (currentDeadCount >= threshold) {
                // Strict cooldown lock
                await context.redis.set(`dead_lock:${postId}`, 'locked', { expiration: new Date(Date.now() + cooldownMs) });
                await context.redis.del(`dead_count:${postId}`);
                const messageBody = `A dead post has received comments exceeding the threshold.\n\nPost: https://reddit.com${post.permalink}`;
                await sendModmail(postId, messageBody, context, post);
            }
        }
        // Phase 2: Variable Notifier Evaluation (Static & Velocity)
        else {
            // 2A. Static Multi-Stage Evaluation
            if (settings.global_status_static?.[0] !== 'disabled' && config.static_untracked !== 'true') {
                const staticThreshStr = config.static_thresholds || settings.default_static_thresholds || '20, 50, 100';
                const staticArr = staticThreshStr.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !isNaN(n));
                const currentStage = Number(config.static_stage || '0');
                if (currentStage < staticArr.length) {
                    const target = staticArr[currentStage];
                    if (post.numberOfComments >= target) {
                        // Advance the stage
                        await context.redis.hSet(`config:${postId}`, { static_stage: (currentStage + 1).toString() });
                        const messageBody = `Static threshold Stage ${currentStage + 1} (${target} comments) reached for post!\n\nPost: https://reddit.com${post.permalink}`;
                        await sendModmail(postId, messageBody, context, post);
                    }
                }
            }
            // 2B. Velocity Evaluation
            if (settings.global_status_velocity?.[0] !== 'disabled' && config.velocity_untracked !== 'true') {
                const velThresh = config.velocity_threshold ? Number(config.velocity_threshold) : Number(settings.default_velocity_threshold || 10);
                const velWinMs = config.velocity_window_ms ? Number(config.velocity_window_ms) : Number(settings.default_velocity_window || 60) * 60 * 1000;
                if (velWinMs > 0 && velThresh > 0) {
                    const lockExists = await context.redis.get(`velocity_lock:${postId}`);
                    if (!lockExists) {
                        await context.redis.zAdd(`velocity:${postId}`, { score: Date.now(), member: commentId });
                        await context.redis.zRemRangeByScore(`velocity:${postId}`, 0, Date.now() - velWinMs);
                        const count = await context.redis.zCard(`velocity:${postId}`);
                        if (count >= velThresh) {
                            // Strict cooldown lock instead of window lock
                            await context.redis.set(`velocity_lock:${postId}`, 'locked', { expiration: new Date(Date.now() + cooldownMs) });
                            const messageBody = `Velocity threshold (${velThresh} comments in ${velWinMs / 60000} mins) reached!\n\nPost: https://reddit.com${post.permalink}`;
                            await sendModmail(postId, messageBody, context, post);
                        }
                    }
                }
            }
        }
    },
});
// Modmail Helper
async function sendModmail(postId, body, context, post) {
    const convId = await context.redis.get(`modmail_conv:${postId}`);
    if (convId) {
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
        const subject = `SafeComments for ${post.title}`;
        const newConv = await context.reddit.modMail.createConversation({
            subredditName: currentSubreddit.name,
            subject: subject,
            body: body,
        });
        if (newConv && newConv.conversation?.id) {
            await context.redis.set(`modmail_conv:${postId}`, newConv.conversation.id);
        }
    }
    catch (error) {
        console.error(`[Modmail] Critical error creating modmail:`, error);
    }
}
export default Devvit;
