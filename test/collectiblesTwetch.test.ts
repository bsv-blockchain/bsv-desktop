import { describe, expect, it } from 'vitest'
import { LockingScript, Utils } from '@bsv/sdk'
import { frequency, parseTwetch, rarestFirst, stats } from '../src/lib/pages/Dashboard/Collectibles/twetch'
import { twetchCandidate } from '../src/lib/pages/Dashboard/Collectibles/collectiblesModel'

const contract = '032d07205bb89fc56081925a9cfa6a486a4f32d2620e7c4812a43b79a2c554a7'
// Apu Foxes #1469, output 10 of a1c950eb…6972a39d.
const fox = {
  "attributes": [
    {
      "count": 1000,
      "rarity": "Common",
      "trait_type": "background",
      "value": "chad orange"
    },
    {
      "count": 41943,
      "rarity": "Common",
      "trait_type": "back",
      "value": "None"
    },
    {
      "count": 4344,
      "rarity": "Common",
      "trait_type": "fox",
      "value": "Black Fox"
    },
    {
      "count": 1858,
      "rarity": "Common",
      "trait_type": "body",
      "value": "Blue Shirt"
    },
    {
      "count": 608,
      "rarity": "Rare",
      "trait_type": "mouth",
      "value": "Shocked"
    },
    {
      "count": 2219,
      "rarity": "Common",
      "trait_type": "eyes",
      "value": "Sigh"
    },
    {
      "count": 189,
      "rarity": "Uncommon",
      "trait_type": "head item",
      "value": "Chef Hat"
    },
    {
      "count": 121,
      "rarity": "Rare",
      "trait_type": "item",
      "value": "Crossbow"
    },
    {
      "count": 41024,
      "rarity": "Common",
      "trait_type": "Animated",
      "value": "No"
    },
    {
      "count": 41569,
      "rarity": "Common",
      "trait_type": "Tier",
      "value": "None"
    },
    {
      "count": 41595,
      "rarity": "Common",
      "trait_type": "1 of 1",
      "value": "None"
    },
    {
      "count": 41974,
      "rarity": "Common",
      "trait_type": "Finish",
      "value": "None"
    },
    {
      "count": 41989,
      "rarity": "Common",
      "trait_type": "Interactive",
      "value": "No"
    }
  ],
  "description": "42,000 Apu Foxes on Bitcoin",
  "image": "b://95711487a0c9aed2fafa14e8e2b95a55fe810410d19183fb902ac404f904c14b",
  "number": 1469,
  "rank": 24310,
  "rarity": "Common",
  "score": "166.27",
  "series": 42000,
  "title": "Apu Foxes #1469"
}

function script(data: object) {
  const json = Utils.toHex(Utils.toArray(JSON.stringify(data), 'utf8'))
  return LockingScript.fromASM('OP_HASH160 429120f9aeed632208576f2d8084ef77e6ec9ef5 OP_EQUALVERIFY OP_DUP OP_HASH160 e101e22f2a72c6b0a731bc401fdcb7e9e1bc9991 OP_EQUALVERIFY OP_CHECKSIG OP_RETURN ' + json).toHex()
}

describe('Twetch trait display', () => {
  it('separates statistics, keeps all 13 attributes and ranks them by frequency without changing tiers', () => {
    const item = twetchCandidate({
      outpoint: 'a1c950eb2eb0d9fa28a114504cbaf659fc63a43b4198b19f53a52b1c6972a39d.10',
      customInstructions: JSON.stringify({ contract }), lockingScript: script(fox), satoshis: 546
    }, 'collectibles')!
    expect(item.traits).toHaveLength(13)
    const details = item.twetch!
    expect(stats(details, 'en').map(([, value]) => value)).toEqual(['Common', '#24,310', '42,000', '166.27'])
    expect(rarestFirst(details).slice(0, 3).map(a => [a.value, a.rarity, a.count, frequency(a.count, details.series, 'en')])).toEqual([
      ['Crossbow', 'Rare', 121, '0.29%'],
      ['Chef Hat', 'Uncommon', 189, '0.45%'],
      ['Shocked', 'Rare', 608, '1.45%']
    ])
    expect(details.attributes[0].name).toBe('background')
    expect(item.traits[0]).toEqual(['item', 'Crossbow'])
  })

  it('handles missing or invalid counts without inventing percentages or losing repeated traits', () => {
    const details = parseTwetch(script({ ...fox, attributes: [
      { trait_type: 'color', value: 'A', count: -1 }, { trait_type: 'color', value: 'B', count: 42001 },
      { trait_type: 'color', value: 'C', count: '1' }, { trait_type: 'color', value: 'D' }
    ] }), contract)!.details
    expect(rarestFirst(details).map(a => a.value)).toEqual(['C', 'A', 'B', 'D'])
    expect(details.attributes.map(a => frequency(a.count, details.series, 'en'))).toEqual(['', '', '<0.01%', ''])
    expect(frequency(7, undefined)).toBe('')
    expect(frequency(7, 0)).toBe('')
    expect(frequency(121, 42000, 'de')).toContain('0,29')
  })
})
