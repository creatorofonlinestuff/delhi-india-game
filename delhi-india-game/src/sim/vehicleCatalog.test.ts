import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VEHICLE_CATALOG,
  VEHICLE_IDS,
  getVehicleCockpitProfile,
} from './vehicleCatalog';

test('vehicle catalog exposes four selectable vehicles with finite cockpit profiles', () => {
  assert.deepEqual(VEHICLE_IDS, ['suv', 'hatchback', 'offroader', 'bike']);
  for (const id of VEHICLE_IDS) {
    const spec = VEHICLE_CATALOG[id];
    assert.ok(spec.massKg > 0, `${id} mass`);
    assert.ok(spec.driveForceN > 0, `${id} drive force`);
    assert.ok(spec.widthScale > 0 && spec.heightScale > 0 && spec.lengthScale > 0);

    const profile = getVehicleCockpitProfile(id);
    const numericKeys = [
      'cameraX',
      'cameraY',
      'cameraZ',
      'dashScaleX',
      'dashScaleY',
      'dashScaleZ',
      'dashOffsetY',
      'dashOffsetZ',
      'steeringWheelScale',
      'mirrorYOffset',
    ] as const;
    for (const key of numericKeys) {
      assert.ok(Number.isFinite(profile[key]), `${id}.${key} must be finite`);
    }
    assert.ok(profile.dashScaleX > 0 && profile.dashScaleY > 0 && profile.dashScaleZ > 0);
  }

  assert.equal(getVehicleCockpitProfile('bike').hasSteeringWheel, false);
  assert.equal(getVehicleCockpitProfile('bike').hasWipers, false);
  assert.equal(getVehicleCockpitProfile('suv').hasWipers, true);
  assert.equal(getVehicleCockpitProfile('suv').hasSteeringWheel, true);
  assert.equal(getVehicleCockpitProfile().cameraX, 0);
});
