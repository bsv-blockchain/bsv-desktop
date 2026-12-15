#!/usr/bin/env python3
"""Regenerates src/lib/services/messaging/emojiData.ts from emojibase-data (MIT).

Usage: npm pack emojibase-data@18 && tar xzf emojibase-data-*.tgz && python3 scripts/generate-emoji-data.py package > src/lib/services/messaging/emojiData.ts
"""
import json, sys
root = sys.argv[1] if len(sys.argv) > 1 else 'package'
data = json.load(open(f'{root}/en/compact.json'))
sc = json.load(open(f'{root}/en/shortcodes/emojibase.json'))
rows = sorted([d for d in data if 'group' in d and d['group'] != 2], key=lambda d: (d['group'], d.get('order', 0)))
gmap = {0: 0, 1: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6, 8: 7, 9: 8}
print('/**\n * Emoji for the picker, from emojibase-data 18 (MIT, https://emojibase.dev), trimmed: per emoji its\n * character, group, English name and search words (shortcodes and tags). Generated; don\'t edit by hand.\n * Regenerate with scripts/generate-emoji-data.py.\n */\n')
print("export const EMOJI_GROUPS = ['smileys', 'people', 'nature', 'food', 'travel', 'activities', 'objects', 'symbols', 'flags'] as const")
print('export type EmojiGroup = typeof EMOJI_GROUPS[number]\n')
print('/** [emoji, group index into EMOJI_GROUPS, name, search words, takes skin tones (1)] */')
print('export type EmojiRow = [string, number, string, string, number]\n')
print('// prettier-ignore\nexport const EMOJI: EmojiRow[] = [')
for d in rows:
    codes = sc.get(d['hexcode'], [])
    codes = [codes] if isinstance(codes, str) else codes
    tags = [t for t in d.get('tags', []) if t not in d['label'].lower().split()]
    words = ' '.join(dict.fromkeys(codes + tags))
    print('  ' + json.dumps([d['unicode'], gmap[d['group']], d['label'], words, 1 if 'skins' in d else 0], ensure_ascii=False) + ',')
print(']')
