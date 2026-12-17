/**
 * Vercel Serverless Function: /api/media-hub
 * Live YouTube Channel RSS Feed aggregator for the 4 Official Channels:
 *  1. BK S Calicut Live (UCTrf0g3Dpi5lW-jddmPlOpA)
 *  2. Supreme Light Creations (UC98sbhynzcgLlx9x-SYi6zg)
 *  3. BK Sheeba (UCtj3aB4eYUzi2GssD-g9aBA)
 *  4. BK Sheeja (UCvQFuOM38iAZD7ltMujOq-g)
 *
 * Uses YouTube's public Atom RSS feeds directly (no API key quota exhaustion, no browser CORS)
 * with 1-hour Edge CDN cache revalidation (s-maxage=3600, stale-while-revalidate=300).
 */

const CHANNELS = [
  {
    key: 'liveVideo',
    id: 'bks-calicut',
    channelId: 'UCTrf0g3Dpi5lW-jddmPlOpA',
    name: 'BK S Calicut Live',
    badge: 'LIVE CLASS',
    badgeColor: '#dc2626',
    category: 'live',
    excludeShorts: false
  },
  {
    key: 'podcastVideo',
    id: 'supreme-light',
    channelId: 'UC98sbhynzcgLlx9x-SYi6zg',
    name: 'Supreme Light Creations',
    badge: 'PODCAST',
    badgeColor: '#d97706',
    category: 'podcast',
    excludeShorts: true,
    preferPodcast: true
  },
  {
    key: 'sheebaVideo',
    id: 'bk-sheeba',
    channelId: 'UCtj3aB4eYUzi2GssD-g9aBA',
    name: 'BK Sheeba',
    badge: 'CLASSES',
    badgeColor: '#c13584',
    category: 'sheeba',
    excludeShorts: true
  },
  {
    key: 'sheejaVideo',
    id: 'bk-sheeja',
    channelId: 'UCvQFuOM38iAZD7ltMujOq-g',
    name: 'BK Sheeja',
    badge: 'MEDITATION',
    badgeColor: '#7c3aed',
    category: 'sheeja',
    excludeShorts: true
  }
];

function decodeXmlEntities(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .trim();
}

function extractTag(block, tagName) {
  const escaped = tagName.replace(/[:]/g, '\\:');
  const match = block.match(new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i'));
  return match ? decodeXmlEntities(match[1]) : '';
}

function isShortEntry(entry) {
  const combined = `${entry.title} ${entry.description}`.toLowerCase();
  return (
    (entry.link && entry.link.includes('/shorts/')) ||
    combined.includes('#shorts') ||
    combined.includes('#short') ||
    /\bshorts\b/i.test(entry.title)
  );
}

function isPodcastEntry(entry) {
  const combined = `${entry.title} ${entry.description}`.toLowerCase();
  return (
    combined.includes('podcast') ||
    combined.includes('പോഡ്കാസ്റ്റ്') ||
    combined.includes('പോഡ്കാസ്റ്') ||
    combined.includes('daily murli')
  );
}

function parseYouTubeRss(xml, channelCfg) {
  const entries = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let match;

  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const videoId = extractTag(block, 'yt:videoId');
    if (!videoId) continue;

    const title = extractTag(block, 'title') || `${channelCfg.name} Broadcast`;
    const publishedAt = extractTag(block, 'published') || extractTag(block, 'updated');
    const description = extractTag(block, 'media:description');
    const linkMatch = block.match(/<link[^>]+href="([^"]+)"/i);
    const link = linkMatch ? decodeXmlEntities(linkMatch[1]) : `https://www.youtube.com/watch?v=${videoId}`;

    entries.push({
      id: videoId,
      videoId,
      title,
      channelName: channelCfg.name,
      channelId: channelCfg.channelId,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      link,
      publishedAt,
      badge: channelCfg.badge,
      badgeColor: channelCfg.badgeColor,
      category: channelCfg.category,
      description
    });
  }

  if (entries.length === 0) return null;

  let candidates = entries;
  if (channelCfg.excludeShorts) {
    const nonShorts = entries.filter(e => !isShortEntry(e));
    if (nonShorts.length > 0) candidates = nonShorts;
  }

  if (channelCfg.preferPodcast) {
    const podcastMatch = candidates.find(isPodcastEntry);
    if (podcastMatch) return podcastMatch;
  }

  return candidates[0];
}

async function fetchChannelLatest(channelCfg) {
  const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelCfg.channelId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(rssUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; BKKozhikodeBot/1.0)',
        'Accept': 'application/atom+xml, application/xml, text/xml'
      }
    });
    if (!res.ok) {
      throw new Error(`RSS HTTP ${res.status}`);
    }
    const xml = await res.text();
    return parseYouTubeRss(xml, channelCfg);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const results = await Promise.allSettled(CHANNELS.map(ch => fetchChannelLatest(ch)));
  const payload = {
    success: true,
    source: 'youtube-rss',
    updatedAt: new Date().toISOString(),
    channels: []
  };

  let fetchedCount = 0;
  CHANNELS.forEach((ch, idx) => {
    const settled = results[idx];
    const video = settled.status === 'fulfilled' ? settled.value : null;
    payload[ch.key] = video;
    if (video) {
      fetchedCount += 1;
      payload.channels.push(video);
    }
  });

  if (fetchedCount === 0) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      success: false,
      error: 'Unable to fetch YouTube RSS feeds at this moment.'
    });
    return;
  }

  // Revalidate every 1 hour (3600s) when all 4 channels succeed; shorter (120s) on partial failure
  const sMaxAge = fetchedCount === CHANNELS.length ? 3600 : 120;
  res.setHeader('Cache-Control', `public, max-age=300, s-maxage=${sMaxAge}, stale-while-revalidate=300`);
  res.status(200).json(payload);
};
