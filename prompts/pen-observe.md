[手绘观察] 用户在 `{{sketchWidgetId}}`（rev={{sketchRevision}}）停笔；白板组件：
{{boardSummary}}
有明显错误或需提醒时，调 `board_call_widget`（`type: "card"`, `props: { variant: "annotation", markdown: "..." }`, `anchorWidgetId: "{{sketchWidgetId}}"`）贴批注并简短回应；否则仅回复 `[SILENT_OK]`。
