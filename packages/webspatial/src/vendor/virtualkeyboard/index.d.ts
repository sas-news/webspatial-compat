export interface KeyboardEvent {
  type: string
  /** `bksp`, `enter`, `space`, `close`, `shift`, `lang`, a layout or the character. */
  key: string
  /** Text to insert, if any. */
  char: string | null
}
export const events: {
  KEYDOWN: string
  addEventListener(type: string, listener: (event: KeyboardEvent) => void): void
  removeEventListener(type: string, listener: (event: KeyboardEvent) => void): void
}
export function init(config: object): void
export function getCanvas(): HTMLCanvasElement
export function getLanguage(): string
export function selectLanguage(language: string): void
export function setLayout(name: string): void
export function setScreenSizeInPixels(width: number, height: number, devicePixelRatio: number): void
/** Positions are canvas pixels. */
export function setMousePos(x: number, y: number): void
export function setMouseDown(down: boolean, x?: number, y?: number): void
export function getTextureDirty(): boolean
export function setTextureDirty(dirty: boolean): void
/** The middle of a key of the current layout, in canvas pixels. */
export function locateKey(char: string): { x: number; y: number } | null
/** The key pointed at or held. */
export function getActiveElement(): { char: string; extra?: unknown[] } | null | undefined
/** Shows the variants of the held key at once. */
export function flickUp(): void
/** The first row of pixels that belongs to the board, below room for popups. */
export function getBoardTop(): number
