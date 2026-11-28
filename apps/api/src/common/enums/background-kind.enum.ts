// What a saved background draws under the slide text. A colour and a gradient
// are drawn by the desktop itself; an image or a video is the workspace's
// media. No migration for a new value: the column is plain text, and the
// desktop maps each value exhaustively.
export enum BackgroundKind {
  SOLID = 'solid',
  GRADIENT = 'gradient',
  IMAGE = 'image',
  VIDEO = 'video',
}
