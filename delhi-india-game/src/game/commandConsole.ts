export interface CommandResult {
  success: boolean;
  message: string;
  action?: {
    type: 'tp' | 'time' | 'weather' | 'speed' | 'spawn' | 'clear' | 'climate' | 'nightshield' | 'help';
    arg?: string;
    value?: number;
  };
}

export function parseMinecraftCommand(input: string): CommandResult {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) {
    return {
      success: false,
      message: 'Commands must start with "/" (e.g., /tp pinjore_nh5, /time set 1700, /defrost on, /ac 19)',
    };
  }
  const parts = trimmed.slice(1).trim().split(/\s+/);
  const cmd = parts[0]?.toLowerCase();
  const arg1 = parts[1]?.toLowerCase();
  const arg2 = parts[2];

  switch (cmd) {
    case 'tp':
    case 'teleport': {
      const targetQuery = parts.slice(1).join(' ').trim();
      return {
        success: true,
        message: `Teleporting to ${targetQuery || 'destination'}...`,
        action: { type: 'tp', arg: targetQuery || 'spr_gurugram' },
      };
    }
    case 'time':
      if (arg1 === 'set' && arg2) {
        const val = parseInt(arg2, 10);
        return {
          success: true,
          message: `Setting departure/time to ${arg2}`,
          action: { type: 'time', arg: arg2, value: val },
        };
      }
      return {
        success: false,
        message: 'Usage: /time set [1700|5pm|18:30|dawn|day|golden|dusk|night]',
      };
    case 'weather':
      if (['auto', 'summer', 'monsoon', 'golden', 'winter', 'live'].includes(arg1)) {
        return {
          success: true,
          message: `Setting weather to ${arg1}`,
          action: { type: 'weather', arg: arg1 },
        };
      }
      return {
        success: false,
        message: 'Usage: /weather [auto|summer|monsoon|golden|winter|live]',
      };
    case 'speed': {
      const spd = parseFloat(arg1);
      if (!isNaN(spd)) {
        return {
          success: true,
          message: `Setting speed limit to ${spd} km/h`,
          action: { type: 'speed', value: spd },
        };
      }
      return { success: false, message: 'Usage: /speed [km/h]' };
    }
    case 'ac':
    case 'climate': {
      const tempNum = parseFloat(arg1);
      if (!isNaN(tempNum)) {
        return {
          success: true,
          message: `Setting cabin climate to ${tempNum}°C`,
          action: { type: 'climate', arg: 'set_temp', value: tempNum },
        };
      }
      if (arg1 === 'off' || arg1 === 'cool' || arg1 === 'heat' || arg1 === 'auto') {
        return {
          success: true,
          message: `Cabin climate → ${arg1.toUpperCase()}`,
          action: { type: 'climate', arg: arg1 },
        };
      }
      return { success: false, message: 'Usage: /ac [16..28|cool|heat|auto|off]' };
    }
    case 'defrost':
    case 'defroster':
    case 'defog': {
      const off = arg1 === 'off' || arg1 === '0' || arg1 === 'false';
      return {
        success: true,
        message: off ? 'Windshield Defroster OFF' : 'Windshield Defroster ON',
        action: { type: 'climate', arg: off ? 'defrost_off' : 'defrost_on' },
      };
    }
    case 'nightshield':
    case 'oled': {
      const argMode = arg1 === 'off' ? 'off' : arg1 === 'on' ? 'on' : 'toggle';
      return {
        success: true,
        message: `Night Shield OLED → ${argMode.toUpperCase()}`,
        action: { type: 'nightshield', arg: argMode },
      };
    }
    case 'spawn':
      return {
        success: true,
        message: `Spawning ${arg1 || 'suv'}`,
        action: { type: 'spawn', arg: arg1 || 'suv' },
      };
    case 'clear':
      return {
        success: true,
        message: 'Cleared all traffic',
        action: { type: 'clear' },
      };
    case 'help':
    case '?':
      return {
        success: true,
        message: 'Commands: /tp [segment], /time set [1700], /weather [monsoon], /ac [19], /defrost [on|off], /nightshield [on|off], /speed [125]',
        action: { type: 'help' },
      };
    default:
      return {
        success: false,
        message: `Unknown command "/${cmd}". Type /help for available commands.`,
      };
  }
}
