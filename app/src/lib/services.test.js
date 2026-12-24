import { expect, test } from 'vitest'
import { mergeServices, serviceOf } from './services.js'

const paramount = [
  { provider_id: 2616, provider_name: 'Paramount Plus Essential', logo_path: '/ess.jpg', url: 'https://ess' },
  { provider_id: 531, provider_name: 'Paramount Plus', logo_path: '/p.jpg', url: 'https://p' },
  { provider_id: 582, provider_name: 'Paramount+ Amazon Channel', logo_path: '/a.jpg', url: 'https://a' },
  { provider_id: 1853, provider_name: 'Paramount Plus Apple TV Channel ', logo_path: '/t.jpg', url: 'https://t' },
]

test('plans and channels are one service with its ways', () => {
  const [p, ...rest] = mergeServices(paramount)
  expect(rest).toEqual([])
  expect(p).toMatchObject({ name: 'Paramount+', logo: '/p.jpg', link: 'https://p', mine: false })
  expect(p.ways).toHaveLength(4)
})
test('the way you pay for gives the link and comes first; so does its service', () => {
  const all = mergeServices([{ provider_id: 8, provider_name: 'Netflix', url: 'https://n' }, ...paramount], { paid: [582] })
  expect(all.map((s) => s.name)).toEqual(['Paramount+', 'Netflix'])
  expect(all[0]).toMatchObject({ mine: true, link: 'https://a', logo: '/p.jpg' })
  expect(all[0].ways[0].name).toBe('Paramount+ Amazon Channel')
})
test('the same offer twice is one way, on your services if either says so', () => {
  const [n] = mergeServices([{ provider_name: 'Netflix', url: 'x' }, { provider_name: 'Netflix', url: 'y', on_my_services: true }])
  expect(n.ways).toEqual([{ name: 'Netflix', logo: null, link: 'y', mine: true }])
})
test('names are the service’s own', () => {
  expect(['Amazon Prime Video with Ads', 'Peacock Premium Plus', 'HBO Max Amazon Channel', 'Hulu'].map((provider_name) => serviceOf({ provider_name }))).toEqual(['Prime Video', 'Peacock', 'HBO Max', 'Hulu'])
})
