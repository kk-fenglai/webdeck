/** Pure types shared by the schema and the permission logic (no imports from @/lib/db). */
export type Level = "manage" | "edit" | "download" | "view";

export type DocDefaults = {
  externalShare: boolean;
  addCollaborators: "edit" | "manage";
  internalOnly: boolean;
  download: "download" | "edit";
  watermark: boolean;
};

export type SpaceSettings = {
  defaultMemberLevel: Level;
  allowExternalShare: boolean;
  allowDownload: boolean;
  watermark: boolean;
};
