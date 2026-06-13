import { z } from "zod";
import { DATE, type LlmTool } from "./types";

export const getWeatherTool: LlmTool = {
  declaration: {
    name: "get_weather",
    description:
      "Forecast/observed weather for a date. Call when the user mentions weather or when suggesting outdoor vs indoor activities.",
    input_schema: {
      type: "object",
      properties: { date: { type: "string", description: "YYYY-MM-DD" } },
      required: ["date"],
    },
  },
  async run(ctx, input) {
    const { date } = z.object({ date: z.string().regex(DATE) }).parse(input);
    const w = await ctx.weather.forLocationOnDate(ctx.profile.location, date);
    return {
      result: w ?? { note: "No forecast available for that date." },
      summary: `Checked the weather for ${date}`,
    };
  },
};
