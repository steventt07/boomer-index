/** Database rate counters and the feedback address field share this expiry. */
export const ADDRESS_DAYS = 30;
export const ADDRESS_NOTICE = `To limit abuse we store a token derived from your IP address. Scheduled cleanup removes it after ${ADDRESS_DAYS} days.`;
export const FEEDBACK_NOTICE = `Our team and its triage bot can read your submission. We keep it until it is no longer needed or you request deletion through the feedback form. ${ADDRESS_NOTICE}`;
