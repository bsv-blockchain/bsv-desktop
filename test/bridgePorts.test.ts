import { describe, expect, it } from 'vitest'
import { bridgePorts } from '../electron/bridgePorts'

describe('local wallet bridge ports', () => {
  it('are 2121 and 3321 unless a dev run moves them', () => {
    expect(bridgePorts(undefined, false)).toEqual([2121, 3321])
    expect(bridgePorts('12121,13321', false)).toEqual([12121, 13321])
    // an installed app never moves them
    expect(bridgePorts('12121,13321', true)).toEqual([2121, 3321])
  })
  it('ignore a setting that is not two distinct unprivileged ports', () => {
    for (const bad of ['12121', '80,13321', '12121,12121', 'a,b', '12121,13321,1', '70000,13321']) {
      expect(bridgePorts(bad, false)).toEqual([2121, 3321])
    }
  })
})
