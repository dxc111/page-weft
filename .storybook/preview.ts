import type { Preview } from "@storybook/html"
import "../stories/pagination.css"

const preview: Preview = {
  parameters: {
    layout: "fullscreen",
    controls: {
      expanded: true
    },
    options: {
      storySort: {
        order: ["开始", "接口", "分页内核"]
      }
    }
  },
  tags: ["autodocs"]
}

export default preview
