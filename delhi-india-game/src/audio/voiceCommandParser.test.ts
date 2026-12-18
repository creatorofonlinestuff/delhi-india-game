import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCockpitVoiceCommand } from './voiceCommandParser';

test('parseCockpitVoiceCommand recognizes radio station and power commands', () => {
  assert.deepEqual(parseCockpitVoiceCommand('Tune to 98.3 Himachal Nature'), {
    type: 'radio_station',
    stationId: 'himachal_nature',
    label: '98.3 Himachal Nature',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Switch to highway traffic news'), {
    type: 'radio_station',
    stationId: 'highway_traffic',
    label: '104.2 Highway Traffic',
  });

  assert.deepEqual(parseCockpitVoiceCommand('change station'), {
    type: 'radio_next',
    label: 'Switch Radio Station',
  });

  assert.deepEqual(parseCockpitVoiceCommand('turn off radio please'), {
    type: 'radio_power',
    enabled: false,
    label: 'Radio OFF',
  });

  assert.deepEqual(parseCockpitVoiceCommand('turn on radio'), {
    type: 'radio_power',
    enabled: true,
    label: 'Radio ON',
  });
});

test('parseCockpitVoiceCommand recognizes HUD mode and photo capture commands', () => {
  assert.deepEqual(parseCockpitVoiceCommand('Hide HUD for cinematic view'), {
    type: 'hud_mode',
    mode: 'photo',
    label: 'HUD: Photo',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Switch to planning mode'), {
    type: 'hud_mode',
    mode: 'planning',
    label: 'HUD: Planning',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Show HUD normal'), {
    type: 'hud_mode',
    mode: 'driving',
    label: 'HUD: Driving',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Toggle HUD'), {
    type: 'hud_toggle',
    label: 'Cycle HUD Mode',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Take a photo snapshot now'), {
    type: 'photo_capture',
    label: 'Photo Capture',
  });

  const unknown = parseCockpitVoiceCommand('how steep is dharampur');
  assert.equal(unknown.type, 'unknown');
});

test('parseCockpitVoiceCommand recognizes defroster, cabin climate AC, and Night Shield OLED commands', () => {
  assert.deepEqual(parseCockpitVoiceCommand('Turn on windshield defroster'), {
    type: 'defroster',
    enabled: true,
    label: 'Windshield Defroster ON',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Disable defroster'), {
    type: 'defroster',
    enabled: false,
    label: 'Windshield Defroster OFF',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Set AC to 19 degrees'), {
    type: 'climate_temp',
    tempC: 19,
    label: 'Cabin AC 19°C',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Make it cooler please'), {
    type: 'climate_temp',
    deltaC: -2,
    mode: 'cool',
    label: 'Cabin Cooler (-2°C)',
  });

  assert.deepEqual(parseCockpitVoiceCommand('Turn on Night Shield mode'), {
    type: 'night_shield',
    enabled: true,
    label: 'Night Shield OLED',
  });
});
