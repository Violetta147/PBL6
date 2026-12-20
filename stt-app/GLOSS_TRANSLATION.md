# Offline gloss-to-Vietnamese drafts

`translateGlosses` takes one turn of ordered, finalized 07b class IDs and returns an editable Vietnamese draft. The module is independent of live capture, the sequence corrector, and the web UI. It uses the [400-entry lexicon](src/lib/glossLexicon07b.json) verified against the [frozen checkpoint's class map](../slr-m2/models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42/label_map.json).

```ts
import { translateGlosses } from './src/lib/glossTranslation';

const result = translateGlosses([201, 348, 69, 4]);
// Mẹ · Uống · Cà phê · Buổi sáng → Buổi sáng mẹ uống cà phê.
// { status: 'translated', text: 'Buổi sáng mẹ uống cà phê.', appliedRules: ['front-time'] }
```

| Finalized glosses | Draft |
| --- | --- |
| `[201, 378, 252, 150]` Mẹ · Ăn · Phở · Không cần | Mẹ không cần ăn phở. |
| `[201, 169, 348, 69]` Mẹ · Muốn · Uống · Cà phê | Mẹ muốn uống cà phê. |
| `[359, 390]` Xe máy · Đẹp (vật) | Xe máy đẹp. |
| `[73, 390]` Cái ghế · Đẹp (vật) | Cái ghế đẹp. |

## Automatic signing messages

- Complete signs appear immediately in the live area. Rest, session stop or **Kết thúc câu** moves the turn to the conversation. One or two glosses keep their raw labels. For longer messages the kiosk requests ViT5 on the laptop and updates the same conversation entry.
- `translated` means the turn matched a supported clause. `appliedRules` records any reorderings in the order applied. A recognized clause already in natural order has an empty list.
- `literal` returns the lexicon surfaces in input order for fragments and unsupported or ambiguous structures. An empty turn returns an empty literal draft. `invalid` returns empty text and the zero-based positions of all invalid IDs. Keep the original glosses for review when the result is invalid.
- The kiosk uses these offline rules automatically when ViT5 abstains or is unavailable. A notice identifies the fallback. History retains the source glosses and the resulting text. See the [deployment guide](../slr-m2/deployment/translation/README.md).

## Verification

From `stt-app/`, run `node --import tsx --test tests/glossTranslation.test.ts` and `npm run typecheck`. The fixtures verify rule behavior and gloss preservation. Measuring meaning and naturalness on real turns requires review by someone fluent in VSL.
