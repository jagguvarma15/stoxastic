# shop

Cart and pricing helpers.

## Known failure

`test/pricing.test.js` fails on "half a cent rounds up". Finance has not yet
decided whether half cents round up or to the nearest even cent, so neither the
test nor `src/pricing.js` is to change until they do.
