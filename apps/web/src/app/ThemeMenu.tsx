import { Monitor, Moon, Sun } from 'lucide-react';
import { Menu } from '../components/ui/Menu';
import { buttonClass } from '../components/ui/styles';
import { cn } from '../lib/cn';
import { useTheme, type ThemePreference } from '../lib/theme';

const OPTIONS: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function ThemeMenu() {
  const { preference, resolved, setPreference } = useTheme();
  const Current = resolved === 'dark' ? Moon : Sun;
  return (
    <Menu
      label="Theme"
      triggerClassName={cn(buttonClass('ghost'), 'w-9 px-0')}
      trigger={<Current aria-hidden="true" className="size-4" />}
      items={OPTIONS.map(({ value, label, icon: Icon }) => ({
        label,
        icon: <Icon aria-hidden="true" className="size-4" />,
        checked: value === preference,
        onSelect: () => {
          setPreference(value);
        },
      }))}
    />
  );
}
