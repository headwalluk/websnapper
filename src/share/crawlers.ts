export const CRAWLER_IDS = ['websnapper', 'facebookexternalhit', 'twitterbot', 'linkedinbot', 'slackbot', 'whatsapp'] as const;
export type CrawlerId = (typeof CRAWLER_IDS)[number];

/** User agents for the ua= parameter. The websnapper one is filled in with the version. */
export const CRAWLERS: Record<Exclude<CrawlerId, 'websnapper'>, { platform: string; userAgent: string }> = {
  facebookexternalhit: { platform: 'Facebook', userAgent: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)' },
  twitterbot: { platform: 'X', userAgent: 'Twitterbot/1.0' },
  linkedinbot: { platform: 'LinkedIn', userAgent: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)' },
  slackbot: { platform: 'Slack', userAgent: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' },
  whatsapp: { platform: 'WhatsApp', userAgent: 'WhatsApp/2.23.20.0 A' },
};

/** The default user agent: websnapper's own, with a link to the project. */
export function websnapperUserAgent(version: string): string {
  return `websnapper/${version} (+https://github.com/headwalluk/websnapper)`;
}
