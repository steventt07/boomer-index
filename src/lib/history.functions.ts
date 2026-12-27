import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readBiggestMovers, readCompanyHistory, readCompositeHistory } from "./history.server";

export const getCompanyHistory = createServerFn({ method: "GET" })
  .validator((input) =>
    z
      .object({
        domain: z
          .string()
          .trim()
          .toLowerCase()
          .min(3)
          .max(253)
          .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/),
      })
      .parse(input),
  )
  .handler(async ({ data }) => readCompanyHistory(data.domain));

export const getCompositeHistory = createServerFn({ method: "GET" }).handler(async () =>
  readCompositeHistory(),
);
export const getBiggestMovers = createServerFn({ method: "GET" }).handler(async () =>
  readBiggestMovers(),
);
