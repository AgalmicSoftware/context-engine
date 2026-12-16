// These placeholder tags were saved on groups even when no category was chosen.
export const DEFAULT_GROUP_TAGS = ['group', 'event', 'idea', 'demographic', 'location'];
export const hasDefaultGroupTags = (tags: readonly string[]) =>
  tags.length === DEFAULT_GROUP_TAGS.length &&
  DEFAULT_GROUP_TAGS.every((tag) => tags.some((value) => value.trim().toLowerCase() === tag));
