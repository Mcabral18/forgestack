/** Injectable time source, so expiry rules can be tested with a controlled clock. */
export type Clock = () => Date;

export const systemClock: Clock = () => new Date();
