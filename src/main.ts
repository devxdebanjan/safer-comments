import { Devvit } from '@devvit/public-api';
import { appSettings } from './settings.js';
import { notifierForm, untrackForm } from './forms.js';
import { getOldPostWindowMs, sendModmail } from './utils.js';

Devvit.configure({
  redditAPI: true,
  redis: true,
});

// 1. App settings (Global Defaults)
Devvit.addSettings(appSettings);

// 2. UI Menus
Devvit.addMenuItem({
  location: 'post',
  label: 'Configure Comment Notifier',
  forUserType: 'moderator',
  onPress: async (event, context) => {
    const postId = context.postId!;
    console.log(`[Menu] Mod opened Configure Comment Notifier for post ${postId}`);
    const config = await context.redis.hGetAll(`config:${postId}`);
    const settings = await context.settings.getAll();

    // Pull custom config OR fall back to global settings to pre-populate form
    const currentStatic = config.static_thresholds || (settings.default_static_thresholds as string) || '20, 50, 100';
    const currentVelThresh = config.velocity_threshold ? Number(config.velocity_threshold) : (settings.default_velocity_threshold as number) || 10;
    const currentVelWinMs = config.velocity_window_ms ? Number(config.velocity_window_ms) : ((settings.default_velocity_window as number) || 60) * 60000;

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
    const postId = context.postId!;
    console.log(`[Menu] Mod checked Notifier Status for post ${postId}`);
    const config = await context.redis.hGetAll(`config:${postId}`);
    const settings = await context.settings.getAll();
    const post = await context.reddit.getPostById(postId);

    const postAgeMs = Date.now() - post.createdAt.getTime();
    const oldPostWindowSetting = (settings.old_post_window as string[])?.[0] || '30_days';
    const oldPostWindowMs = getOldPostWindowMs(oldPostWindowSetting);

    if (postAgeMs > oldPostWindowMs) {
      const oldPostStatus = config.old_post_untracked === 'true' ? 'Untracked' : 'Tracked';
      context.ui.showToast(`Old Post tracking: ${oldPostStatus}`);
    } else {
      const staticStr = config.static_thresholds || (settings.default_static_thresholds as string) || '20, 50, 100';
      const staticStage = config.static_stage || '0';
      const staticStatus = config.static_untracked === 'true' ? 'Untracked' : `Stage ${staticStage} (${staticStr})`;

      const velThresh = config.velocity_threshold || settings.default_velocity_threshold;
      const velWinMs = config.velocity_window_ms ? Number(config.velocity_window_ms) : ((settings.default_velocity_window as number) * 60000);
      const velStatus = config.velocity_untracked === 'true' ? 'Untracked' : `${velThresh} cmds / ${velWinMs / 60000} mins`;

      context.ui.showToast(`Static: ${staticStatus} | Vel: ${velStatus}`);
    }
  },
});

Devvit.addMenuItem({
  location: 'post',
  label: 'Start Monitoring Again',
  forUserType: 'moderator',
  onPress: async (event, context) => {
    const postId = context.postId!;
    console.log(`[Menu] Mod restarted monitoring for post ${postId}`);
    await context.redis.del(`velocity_lock:${postId}`);
    await context.redis.del(`dead_lock:${postId}`);
    await context.redis.del(`dead_count:${postId}`);
    await context.redis.del(`velocity:${postId}`);
    context.ui.showToast('All cooldown locks and counters cleared. Monitoring restarted.');
  },
});

Devvit.addMenuItem({
  location: 'post',
  label: 'Manage Notifications Tracking',
  forUserType: 'moderator',
  onPress: async (event, context) => {
    const postId = context.postId!;
    console.log(`[Menu] Mod opened Manage Notifications Tracking for post ${postId}`);
    const config = await context.redis.hGetAll(`config:${postId}`);
    
    const trackStatic = config.static_untracked !== 'true';
    const trackVelocity = config.velocity_untracked !== 'true';
    const trackOldPost = config.old_post_untracked !== 'true';

    context.ui.showForm(untrackForm, {
      trackStatic,
      trackVelocity,
      trackOldPost,
    });
  },
});

// 3. Core Trigger Event
Devvit.addTrigger({
  event: 'CommentSubmit',
  onEvent: async (event, context) => {
    if (!event.comment || !event.post) return;
    const postId = event.post.id;
    const commentId = event.comment.id;
    
    console.log(`[Trigger] New comment ${commentId} on post ${postId}. Processing...`);

    const post = await context.reddit.getPostById(postId);
    const postAgeMs = Date.now() - post.createdAt.getTime();
    
    const settings = await context.settings.getAll();
    const config = await context.redis.hGetAll(`config:${postId}`);
    
    const oldPostWindowSetting = (settings.old_post_window as string[])?.[0] || '30_days';
    const oldPostWindowMs = getOldPostWindowMs(oldPostWindowSetting);

    const cooldownHours = Number(settings.global_cooldown_hours ?? 24);
    const safeCooldownHours = Math.max(0, Math.min(24, isNaN(cooldownHours) ? 24 : cooldownHours));
    const cooldownMs = safeCooldownHours * 60 * 60 * 1000;

    // Phase 1: Old Post Evaluation
    if (postAgeMs > oldPostWindowMs) {
      console.log(`[Trigger] Post ${postId} is older than ${oldPostWindowMs}ms. Evaluating Old Post rules.`);
      if ((settings.global_status_old_post as string[])?.[0] === 'disabled' || config.old_post_untracked === 'true') {
        console.log(`[Trigger] Old post notifier disabled or untracked for ${postId}. Exiting.`);
        return; // Exit if untracked
      }

      const lockExists = await context.redis.get(`dead_lock:${postId}`);
      if (lockExists) {
        console.log(`[Trigger] Cooldown lock exists for dead post ${postId}. Exiting.`);
        return;
      }

      const currentDeadCount = await context.redis.incrBy(`dead_count:${postId}`, 1);
      console.log(`[Trigger] Dead post comment count for ${postId}: ${currentDeadCount}`);
      const threshold = Number(settings.old_post_comment_threshold) || 1;

      if (currentDeadCount >= threshold) {
        console.log(`[Trigger] Dead post comment threshold (${threshold}) reached for ${postId}. Locking for ${cooldownMs}ms and alerting.`);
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
      if ((settings.global_status_static as string[])?.[0] !== 'disabled' && config.static_untracked !== 'true') {
        const staticThreshStr = config.static_thresholds || (settings.default_static_thresholds as string) || '20, 50, 100';
        const staticArr = staticThreshStr.split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => !isNaN(n));
        const currentStage = Number(config.static_stage || '0');

        if (currentStage < staticArr.length) {
          const target = staticArr[currentStage];
          console.log(`[Trigger] Evaluating static stage ${currentStage} for ${postId}. Target: ${target}, Current Comments: ${post.numberOfComments}`);
          if (post.numberOfComments >= target) {
            console.log(`[Trigger] Static threshold stage ${currentStage + 1} reached for ${postId}. Advancing stage and alerting.`);
            // Advance the stage
            await context.redis.hSet(`config:${postId}`, { static_stage: (currentStage + 1).toString() });
            const messageBody = `Static threshold Stage ${currentStage + 1} (${target} comments) reached for post!\n\nPost: https://reddit.com${post.permalink}`;
            await sendModmail(postId, messageBody, context, post);
          }
        }
      }

      // 2B. Velocity Evaluation
      if ((settings.global_status_velocity as string[])?.[0] !== 'disabled' && config.velocity_untracked !== 'true') {
        const velThresh = config.velocity_threshold ? Number(config.velocity_threshold) : Number(settings.default_velocity_threshold || 10);
        const velWinMs = config.velocity_window_ms ? Number(config.velocity_window_ms) : Number(settings.default_velocity_window || 60) * 60 * 1000;

        if (velWinMs > 0 && velThresh > 0) {
          const lockExists = await context.redis.get(`velocity_lock:${postId}`);
          
          if (!lockExists) {
            await context.redis.zAdd(`velocity:${postId}`, { score: Date.now(), member: commentId });
            await context.redis.zRemRangeByScore(`velocity:${postId}`, 0, Date.now() - velWinMs);
            
            const count = await context.redis.zCard(`velocity:${postId}`);
            console.log(`[Trigger] Evaluating velocity for ${postId}. Comments in last ${velWinMs}ms: ${count}/${velThresh}`);
            if (count >= velThresh) {
              console.log(`[Trigger] Velocity threshold breached for ${postId}. Locking for ${cooldownMs}ms and alerting.`);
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

export default Devvit;