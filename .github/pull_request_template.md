## Summary
What does this pull request change and why?

## Related Issues
Closes #

## Verification
- [ ] `ninja -C build/meson && meson test -C build/meson`
- [ ] `(cd sdk && npm test)`
- [ ] `./sdk/node_modules/.bin/tsc -p examples/tsconfig.json --noEmit`
- [ ] `npm --prefix docs run build` (if docs changed)
- [ ] Tested live/nested or via `tests/headless.sh`
