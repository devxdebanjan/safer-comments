import { Devvit } from '@devvit/public-api';

export const appSettings: any[] = [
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
];
