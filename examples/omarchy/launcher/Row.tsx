/**
 * A row of a keyboard overlay's list, as Omarchy's menu lays one out
 * (Menu.qml:1740-1851): an 18-pixel icon (or an application's picture) in a
 * 36-pixel slot 8 in from the edge, the label 6 past it at 16 pixels Medium,
 * the menus it is under in an 11-pixel line below when a search found it
 * deeper, and a "›" at the end of a row that opens a menu. The selected row's
 * text is the accent.
 */

import { Box, Image, Text, translate } from "proscenium";
import { useLook } from "../style.js";
import { inkShift } from "../system/glyphs.js";
import { metrics, useInkMotion } from "./Overlay.js";

export interface RowProps {
  /** A glyph of the shell's font, or of Omarchy's mark font with ICON_FONT. */
  icon?: string;
  iconFont?: string;
  /** An image file in place of the glyph: an application's icon. */
  image?: string | null;
  label: string;
  /** The line under the label: the menus a search found it under. */
  detail?: string;
  selected: boolean;
  /** It opens a menu: a "›" at its end. */
  submenu?: boolean;
  /** At the row's end instead of the "›", e.g. what Return does. */
  trailing?: string;
}

/**
 * A glyph centred on its ink in a SLOT-wide cell: Nerd Font icons overhang
 * their advance to the right, so the cell's middle is not theirs (Menu.qml
 * measures the ink the same way).
 */
export function SlotGlyph({ glyph, font, size, slot, color }: { glyph: string; font?: string; size: number; slot: number; color: string }) {
  const look = useLook();
  const ink = useInkMotion();
  const shift = font ? 0 : Math.round(inkShift(glyph) * size * look.scale) / look.scale;
  return (
    <Text
      font={font ?? look.font}
      size={size}
      width={slot}
      align="center"
      color={color}
      maxLines={1}
      flexShrink={0}
      transform={translate(shift, 0)}
      transition={{ color: ink }}
    >
      {glyph}
    </Text>
  );
}

export function ListRow({ icon, iconFont, image, label, detail, selected, submenu = false, trailing }: RowProps) {
  const look = useLook();
  const ink = useInkMotion();
  const m = metrics(look);
  const { color } = look;
  const tone = selected ? color.current : color.text;
  const size = look.type.iconLarge;
  const hasIcon = icon !== undefined || image !== undefined;
  return (
    <>
      <Box width={hasIcon ? m.iconInset : m.textInset} flexShrink={0} />
      <Box flexDirection="column" flexGrow={1} flexShrink={1} justifyContent="center" gap={look.px(3)}>
        <Box flexDirection="row" alignItems="center">
          {image !== undefined ? (
            <Box width={m.iconSlot} alignItems="center" justifyContent="center" flexShrink={0}>
              {image !== null && (
                <Image
                  src={image}
                  width={size}
                  height={size}
                  fit="contain"
                  // Its slot is held while it loads; it fades in rather than popping.
                  initial={{ opacity: 0 }}
                  transition={{ opacity: look.motion.popupIn }}
                />
              )}
            </Box>
          ) : icon !== undefined ? (
            <SlotGlyph glyph={icon} font={iconFont} size={size} slot={m.iconSlot} color={tone} />
          ) : null}
          {hasIcon && <Box width={m.labelGap} flexShrink={0} />}
          <Text
            font={look.font}
            size={look.type.heading}
            weight={500}
            color={tone}
            maxLines={1}
            flexShrink={1}
            transition={{ color: ink }}
          >
            {label}
          </Text>
        </Box>
        {detail !== undefined && detail !== "" && (
          <Text
            font={look.font}
            size={look.type.small}
            color={color.dim}
            maxLines={1}
            marginLeft={hasIcon ? m.iconSlot + m.labelGap : 0}
            transition={{ color: look.motion.theme }}
          >
            {detail}
          </Text>
        )}
      </Box>
      {trailing !== undefined ? (
        <Text font={look.font} size={look.type.small} color={color.dim} maxLines={1} flexShrink={0} marginLeft={m.labelGap}>
          {trailing}
        </Text>
      ) : (
        <Text
          font={look.font}
          size={look.type.heading}
          width={m.trail}
          // Omarchy's "›" at 36% of the row's ink, but at the quiet ink, which keeps 3:1 on the card where 36% does not.
          color={selected ? tone : color.quiet}
          opacity={submenu ? 1 : 0}
          maxLines={1}
          flexShrink={0}
          marginLeft={m.labelGap}
          transition={{ color: ink }}
        >
          ›
        </Text>
      )}
      <Box width={m.trailInset} flexShrink={0} />
    </>
  );
}
