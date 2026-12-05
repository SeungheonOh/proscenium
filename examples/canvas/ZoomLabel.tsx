import { Box, getCamera, launch, moveCamera, Text, useCamera, type OutputInfo } from "proscenium";
import { colors, motion } from "../lib/theme.js";
import { terminal } from "../lib/settings.js";
import { usePaper } from "./paper/Paper.js";

interface ZoomLabelProps {
  output?: OutputInfo;
  selectMode?: boolean;
  onToggleSelect?: () => void;
  onOverview?: () => void;
  onToggleLauncher?: () => void;
}

function BarChip({
  label,
  active = false,
  paddingX = 8,
  onPress,
}: {
  label: string;
  active?: boolean;
  paddingX?: number;
  onPress: () => void;
}) {
  return (
    <Box
      height={24}
      paddingX={paddingX}
      radius={7}
      alignItems="center"
      justifyContent="center"
      fill={active ? colors.accentSoft : "#0000000a"}
      border={{ width: 1, color: active ? `${colors.accent}66` : "#00000012" }}
      cursor="pointer"
      scrollAxis="none"
      transition={motion.pop}
      onPointerDown={onPress}
    >
      <Text size={12} weight={600} color={active ? colors.accent : colors.ink}>
        {label}
      </Text>
    </Box>
  );
}

/** The bar's left side on the canvas: touch-friendly zoom, select/group, paper, apps, and terminal chips. */
export function ZoomLabel({ output, selectMode = false, onToggleSelect, onOverview, onToggleLauncher }: ZoomLabelProps) {
  const camera = useCamera(output?.name);
  const paper = usePaper();
  const percent = Math.round((camera?.zoom ?? 1) * 100);

  function stepZoom(factor: number) {
    const current = getCamera(output?.name);
    const next = Math.min(4, Math.max(0.1, (current?.zoom ?? 1) * factor));
    moveCamera({ zoom: next }, output ? { output: output.name } : undefined);
  }

  function pressZoom() {
    if (percent !== 100) {
      moveCamera({ zoom: 1 }, output ? { output: output.name } : undefined);
    } else if (onOverview) {
      onOverview();
    }
  }

  return (
    <Box flexDirection="row" alignItems="center" gap={4}>
      <BarChip label="−" paddingX={6} onPress={() => stepZoom(1 / 1.3)} />
      <BarChip label={`${percent}%`} active={percent !== 100} paddingX={6} onPress={pressZoom} />
      <BarChip label="+" paddingX={6} onPress={() => stepZoom(1.3)} />
      {onToggleSelect && <BarChip label="Select" active={selectMode} paddingX={7} onPress={onToggleSelect} />}
      <BarChip label="Paper" active={paper.out} paddingX={7} onPress={() => paper.setOut(!paper.out)} />
      {onToggleLauncher && <BarChip label="Apps" paddingX={7} onPress={onToggleLauncher} />}
      <BarChip label=">_" paddingX={6} onPress={() => launch(terminal)} />
    </Box>
  );
}
