import { Devvit } from '@devvit/public-api';

export const notifierForm = Devvit.createForm(
  (data: any) => {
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
  },
  async (event, context) => {
    const staticInput = (event.values.staticThresholds as string) || '';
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

    const postId = context.postId!;
    
    // Save custom configuration and ensure untrack flags are reset if manually re-configured
    await context.redis.hSet(`config:${postId}`, {
      static_thresholds: staticArr.join(','),
      static_stage: '0', 
      static_untracked: 'false',
      velocity_threshold: velThresh.toString(),
      velocity_window_ms: (velWinMin * 60 * 1000).toString(),
      velocity_untracked: 'false',
    });

    console.log(`[Forms] Custom configuration applied for post ${postId}`);
    context.ui.showToast('Custom Notifier configuration applied to this post!');
  }
);

export const untrackForm = Devvit.createForm(
  (data: any) => ({
    title: 'Manage Notifier Tracking',
    fields: [
      {
        name: 'trackStatic',
        label: 'Track Static Notifier',
        type: 'boolean',
        defaultValue: data?.trackStatic ?? true,
      },
      {
        name: 'trackVelocity',
        label: 'Track Velocity Notifier',
        type: 'boolean',
        defaultValue: data?.trackVelocity ?? true,
      },
      {
        name: 'trackOldPost',
        label: 'Track Old Post Notifier',
        type: 'boolean',
        defaultValue: data?.trackOldPost ?? true,
      },
    ],
  }),
  async (event, context) => {
    const postId = context.postId!;
    
    const trackStatic = !!event.values.trackStatic;
    const trackVelocity = !!event.values.trackVelocity;
    const trackOldPost = !!event.values.trackOldPost;
    
    await context.redis.hSet(`config:${postId}`, { 
      static_untracked: (!trackStatic).toString(),
      velocity_untracked: (!trackVelocity).toString(),
      old_post_untracked: (!trackOldPost).toString()
    });
    
    console.log(`[Forms] Tracking preferences updated for post ${postId} - Static: ${trackStatic}, Velocity: ${trackVelocity}, Old Post: ${trackOldPost}`);
    context.ui.showToast('Tracking preferences updated successfully!');
  }
);
