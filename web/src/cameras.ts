import type { Source } from './engine/monitor'

export interface Camera {
  id: string
  name: string
  city: string
  tz: string
  lat: number
  lon: number
  kind: 'hls' | 'clip' | 'still' | 'recording'
  url: string
  thumb: string
  /** Focal length / frame width, measured from lane markings of known length. See tests/speed.test.ts. */
  focal?: number
}

export const PARK_MEAD_FOCAL = 1.8

const london = (id: string, name: string): Camera => {
  const base = `https://s3-eu-west-1.amazonaws.com/jamcams.tfl.gov.uk/${id}`
  return { id, name, city: 'London', tz: 'Europe/London', lat: 51.5, lon: -0.12, kind: 'clip', url: `${base}.mp4`, thumb: `${base}.jpg` }
}
const california = (d: number, stream: string, image: string, name: string, city = 'California'): Camera => ({
  id: stream, name, city, tz: 'America/Los_Angeles', lat: 34, lon: -118.2, kind: 'hls',
  url: `https://wzmedia.dot.ca.gov/D${d}/${stream}.stream/playlist.m3u8`,
  thumb: `https://cwwp2.dot.ca.gov/data/d${d}/cctv/image/${image}/${image}.jpg`,
})
const singapore = (id: string, name: string): Camera => ({
  id, name, city: 'Singapore', tz: 'Asia/Singapore', lat: 1.35, lon: 103.8, kind: 'still', url: `/api/still/${id}`, thumb: `/api/still/${id}`,
})
const recorded = (id: string, name: string): Camera => ({
  id: `rec-${id}`, name, city: 'Recorded', tz: 'Europe/London', lat: 51.5, lon: -0.12, kind: 'recording', url: `/clips/${id}.mp4`, thumb: '',
})

/** Hand-picked public feeds from the road authorities themselves. */
export const CAMERAS: Camera[] = [
  { ...london('00002.00338', 'A2 at Park Mead'), focal: PARK_MEAD_FOCAL },
  london('00001.03707', 'Lewisham High Street'),
  london('00001.08000', 'Hanger Lane'),
  london('00001.01467', 'A10 at Carterhatch Lane'),
  london('00001.03764', 'A20 Sidcup Road'),
  london('00001.06520', 'Buckingham Palace Road'),
  london('00001.09711', 'Seven Sisters Road'),
  london('00001.03654', 'Old Kent Road'),
  california(12, 'SB405Bristol', 'i405141bristol', 'I-405 at Bristol'),
  california(7, 'CCTV-25', 'i525meadowdale', 'I-5 at Meadowdale'),
  california(7, 'CCTV-594', 'us101594vignesst', 'US-101 at Vignes Street'),
  california(7, 'CCTV-865', 'i405865socenturyblvd', 'I-405 at Century Blvd'),
  california(12, 'EB91HARBOR', 'sr91132harborboulevard', 'SR-91 at Harbor Blvd'),
  california(12, 'EB90Placentia', 'sr90516placentiaavesecorner', 'SR-90 at Placentia Ave'),
  california(11, 'C102_SB_5_at_Oceanside_Blvd', 'c102i5oceansideboulevard', 'I-5 at Oceanside Blvd'),
  california(4, 'N101_at_Faith_St_POC', 'tv310us101atfaithstpoc', 'US-101 at Faith Street'),
  singapore('2704', 'Woodlands, to checkpoint'),
  singapore('4712', 'Ayer Rajah Expressway'),
  singapore('4713', 'Tuas checkpoint'),
  singapore('4703', 'Tuas Second Link'),
  { ...recorded('00002.00338', 'A2 at Park Mead'), focal: PARK_MEAD_FOCAL },
  recorded('00001.03707', 'Lewisham High Street'),
  recorded('00001.08000', 'Hanger Lane'),
]

export const CITIES = ['London', 'California', 'Singapore', 'Recorded'] as const

export const describe: Record<Camera['kind'], string> = {
  hls: 'Live video',
  clip: 'Latest ten-second clip, refreshed every few minutes',
  still: 'Still image, refreshed every 20 seconds. Counts only: speed needs video',
  recording: 'Recorded 24 December 2026',
}

/** Sun elevation in degrees; good to about a degree, plenty for "is it light there?". */
export function sunElevation(lat: number, lon: number, at = new Date()): number {
  const rad = Math.PI / 180
  const start = Date.UTC(at.getUTCFullYear(), 0, 1)
  const day = (at.getTime() - start) / 86_400_000
  const declination = -23.44 * Math.cos(rad * (360 / 365.25) * (day + 10))
  const hour = ((day % 1) * 24 - 12) * 15 + lon
  return Math.asin(
    Math.sin(lat * rad) * Math.sin(declination * rad) + Math.cos(lat * rad) * Math.cos(declination * rad) * Math.cos(hour * rad),
  ) / rad
}

export const isDay = (c: Camera, at?: Date) => sunElevation(c.lat, c.lon, at) > 0

/** Follow the sun: moving video in daylight, or a daytime recording when it is dark at every video camera. */
export function bestCamera(at = new Date(), offline: ReadonlySet<string> = new Set()): Camera {
  const up = CAMERAS.filter((c) => !offline.has(c.id))
  return up.find((c) => (c.kind === 'hls' || c.kind === 'clip') && isDay(c, at)) ?? up.find((c) => c.kind === 'recording')!
}

export const toSource = (c: Camera): Source => ({ kind: c.kind, url: c.url, focal: c.focal })
