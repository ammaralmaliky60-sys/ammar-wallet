# DABBIRHA — Motion Identity Beta 1.0

Status: owner-approved temporary public trial v.1.4.2. Beta remains off by default. Previous release v.1.3.1 is preserved at backup/pre-motion-beta-v1.3.1. Device-level acceptance and frame measurements remain pending.

## Architecture
- motion-beta.js manages ephemeral DOM geometry and animation handles only; no financial state.
- motion-beta.css is scoped to body[data-motion-beta]; only the new Settings switch styling is unscoped.
- One preference key: dabbirha-motion-beta-v1 (default off); reduced motion or hidden tab pauses the engine.
- Legacy effects and decorative feedback are bypassed only when Beta is active. Disable restores existing behavior.
- Shared month selector continuity and FLIP use old/new DOM rectangles. Page transitions use bounded, staggered entry. Financial figures are revealed after the accurate formatted value has rendered, not animated via invented balance values.
- WAAPI with CSS keyframe fallback. Dialog exit uses native discrete transitions when supported; old engines use animated entry and immediate native close. No save or confirmation awaits a motion.
- Limit 32 active handles, viewport-only capture, maximum stagger 84 ms. No new dependencies. Assets are cached via service worker.

## Preview on a separate local origin
git fetch origin
git switch feature/motion-identity-beta
npm ci
npm run check
npm start

Open http://localhost:8080/ and enable Settings > الميزات التجريبية > الانتقالات الحركية الجديدة — Beta. Use fictional test data; do not import the production backup. Use the experimental branch for further changes; do not deploy additional changes without approval. To end the trial on a device, disable Beta in Settings. To end the public trial, restore the previous source tree in a new commit and verify the deployed cache; avoid force pushes and preserve financial storage. No automatic expiry was specified.

## Acceptance checklist
- With Beta off, verify original page, modal, and toast behavior. Turn it on/off repeatedly and reload.
- Navigate Home, Transactions, Budget, Reports, Settings; check month selector continuity, card/row FLIP, stagger and RTL.
- Add/edit/delete test expense, income, transfer; verify balances and undo; test reserve operations and financial month archive/reopen.
- Test fast repeated clicks, open/close/reopen sheet, native Escape, error validation and successful toast, and no early success.
- Test offline reload and enabled preference persistence; compare backup and account balances before/after toggling.
- Test iOS Safari, Android Chrome and Android WebView with reduced motion and small viewport; measure frame pacing on devices. 60 FPS is a target, not a verified result.
- Automated tests cover preference, reduced motion, visibility, storage separation, bounded handles, and integration hooks. Real-device acceptance is required before treating the trial as a stable release.
