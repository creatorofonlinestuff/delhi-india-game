import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBiomeAt,
  computeTerrainLayerWeights,
  getBiomeFloraProfile,
  getBiomeSeasonalPalette,
} from './biomes';

test('Biomes classify Haryana plains, Chandigarh grid, Shivalik foothills, Himachal pine, Uttarakhand Sal, and Narkanda alpine accurately', () => {
  assert.equal(classifyBiomeAt(-1350, -8200, 3), 'haryana_arid_plains');
  assert.equal(classifyBiomeAt(-820, -16500, 12), 'chandigarh_garden_city');
  assert.equal(classifyBiomeAt(-220, -17300, 36), 'shivalik_foothills');
  assert.equal(classifyBiomeAt(460, -20600, 220), 'himachal_pine_forest');
  assert.equal(classifyBiomeAt(780, -9000, 35), 'uttarakhand_sal_valley');
  assert.equal(classifyBiomeAt(950, -22200, 410), 'narkanda_alpine_orchard');
});

test('Seasonal palettes eliminate pines below 800m and restrict pine forests to Himachal highlands', () => {
  const haryanaSummer = getBiomeSeasonalPalette('haryana_arid_plains', 'summer');
  const chandigarhSummer = getBiomeSeasonalPalette('chandigarh_garden_city', 'summer');
  const foothillsSummer = getBiomeSeasonalPalette('shivalik_foothills', 'summer');
  const salSummer = getBiomeSeasonalPalette('uttarakhand_sal_valley', 'summer');
  const himachalSummer = getBiomeSeasonalPalette('himachal_pine_forest', 'summer');
  const himachalMonsoon = getBiomeSeasonalPalette('himachal_pine_forest', 'monsoon');

  assert.equal(haryanaSummer.pineRatio, 0);
  assert.equal(chandigarhSummer.pineRatio, 0);
  assert.equal(foothillsSummer.pineRatio, 0);
  assert.equal(salSummer.pineRatio, 0);
  assert.ok(haryanaSummer.aridScrubRatio > 0.7, 'Haryana plains emphasize arid scrub');
  assert.ok(
    himachalSummer.treeDensity > haryanaSummer.treeDensity * 4,
    'Himachal pine forests have >4x denser tree coverage than Haryana plains'
  );
  assert.ok(himachalSummer.pineRatio > 0.85, 'Himachal mountains are dominated by pines');
  assert.notEqual(
    himachalSummer.groundBaseHex,
    himachalMonsoon.groundBaseHex,
    'Seasonal weather shifts terrain palette'
  );
});

test('Regional flora zoning enforces Kikar/Neem in Haryana, Banyan/Peepal/Ashoka in Chandigarh, and Chir Pine/Deodar strictly >= 800m', () => {
  const haryanaFlora = getBiomeFloraProfile('haryana_arid_plains', 240);
  assert.equal(haryanaFlora.pineAllowed, false);
  assert.ok(haryanaFlora.speciesWeights.some((s) => s.species === 'kikar'));
  assert.ok(haryanaFlora.speciesWeights.some((s) => s.species === 'neem'));
  assert.ok(!haryanaFlora.speciesWeights.some((s) => s.species === 'chir_pine' || s.species === 'deodar'));

  const chdFlora = getBiomeFloraProfile('chandigarh_garden_city', 334);
  assert.equal(chdFlora.pineAllowed, false);
  assert.ok(chdFlora.speciesWeights.some((s) => s.species === 'banyan'));
  assert.ok(chdFlora.speciesWeights.some((s) => s.species === 'peepal'));
  assert.ok(chdFlora.speciesWeights.some((s) => s.species === 'ashoka'));
  assert.ok(!chdFlora.speciesWeights.some((s) => s.species === 'chir_pine'));

  const lowFoothills = getBiomeFloraProfile('shivalik_foothills', 560);
  assert.equal(lowFoothills.pineAllowed, false);

  const kasauliHills = getBiomeFloraProfile('himachal_pine_forest', 1240);
  assert.equal(kasauliHills.pineAllowed, true);
  assert.ok(kasauliHills.speciesWeights.some((s) => s.species === 'chir_pine'));
  assert.ok(kasauliHills.speciesWeights.some((s) => s.species === 'deodar'));
});

test('Multi-layered terrain weights shift from arid Haryana soil to pine forest floor and exposed sandstone rock on cliffs', () => {
  const plains = computeTerrainLayerWeights(-1350, -8200, 2, 0.02);
  const pineSlope = computeTerrainLayerWeights(460, -20600, 220, 0.15);
  const cliffWall = computeTerrainLayerWeights(460, -20600, 220, 0.88);

  assert.ok(plains.aridSoil + plains.farmlandCrop > 0.85, 'Haryana plains weighted toward arid soil & crops');
  assert.ok(pineSlope.pineForestFloor > 0.5, 'Himachal slope weighted toward pine forest floor');
  assert.ok(cliffWall.sandstoneRock > 0.85, 'Steep Shivalik cliffs expose sandstone rock');
});
