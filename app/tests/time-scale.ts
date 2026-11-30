// Timing checks are set on a developer machine; a shared CI runner is slower. CI sets VIC_TIME_SCALE (see ci.yml),
// so a budget there is the same budget scaled, never a different number.
export const TIME_SCALE = Number(process.env.VIC_TIME_SCALE || 1);
