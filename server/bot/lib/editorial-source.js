'use strict';

const ORIGIN = 'https://zecblock.com';

function sourceUrl(value) {
  const url = new URL(value);
  if (url.origin !== ORIGIN || url.username || url.password || /^\/(?:api|v1)(?:\/|$)/.test(url.pathname)) {
    throw new Error('Unexpected editorial source URL');
  }
  return url.toString();
}

function chartSource(story, original) {
  const e = story.evidence || {};
  // Legacy activity evidence carries its original pre-rebrand sourceUrl. It is
  // provenance, not an override of the current builder's canonical destination.
  if (e.editorialSourceUrl) return sourceUrl(e.editorialSourceUrl);
  const chart = story.type === 'activity_daily' ? e.metric === 'share' ? 'privacy-adoption'
    : ['shielded', 'total'].includes(e.metric) ? 'daily-activity' : null
    : story.type === 'network_signal' ? ({ mvrv: 'mvrv', daily_fees_zat: null,
        shield_volume_zat: 'flow-volume', deshield_volume_zat: 'flow-volume' })[e.metric]
        : null;
  return chart ? `${ORIGIN}/charts/${chart}?range=30d` : original;
}

// The source link stays in the post itself; no separate source reply.
function preparePublication(story) {
  if (!story.content || story.content.length > 280) throw new Error('Refusing invalid editorial copy');
  const links = [...story.content.matchAll(/https?:\/\/[^\s]+/g)];
  // Source-less internal fixtures and legacy callers post as written.
  if (!links.length) return { content: story.content, sourceReply: null, url: null };
  if (links.length !== 1 || story.content.slice(links[0].index + links[0][0].length).trim()) {
    throw new Error('Editorial source must be one trailing URL');
  }
  const original = sourceUrl(links[0][0]);
  const text = story.content.slice(0, links[0].index).trim();
  if (!text) throw new Error('Editorial parent has no story');
  // Prefer the chart page; keep the builder's own link if the chart URL would
  // push the post past 280 characters (the X client truncates longer copy).
  const chart = chartSource(story, original);
  const url = `${text}\n\n${chart}`.length <= 280 ? chart : original;
  return { content: `${text}\n\n${url}`, sourceReply: null, url };
}

module.exports = { preparePublication, sourceUrl };
