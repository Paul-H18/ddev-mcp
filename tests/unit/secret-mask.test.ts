import { MASK, maskSecrets } from "../../src/secret-mask.js";

test("masks values under secret-looking keys", () => {
  expect(
    maskSecrets({
      key: "base64:abc",
      previous_keys: ["old"],
      cipher: "AES-256-CBC",
      mysql: { password: "s3cret", host: "db", username: "db" },
      services: { stripe: { secret: "sk_x", key: "pk_x" }, mailgun: { api_key: "k" } },
      redis: { password: null },
      passport: { private_key: "-----BEGIN" },
      auth: { guards: { web: { driver: "session" } } },
      encrypt: true,
    })
  ).toEqual({
    key: MASK,
    previous_keys: [MASK],
    cipher: "AES-256-CBC",
    mysql: { password: MASK, host: "db", username: "db" },
    services: { stripe: { secret: MASK, key: MASK }, mailgun: { api_key: MASK } },
    redis: { password: null },
    passport: { private_key: MASK },
    auth: { guards: { web: { driver: "session" } } },
    encrypt: true,
  });
});

test("masks passwords in URLs", () => {
  expect(maskSecrets({ url: "mysql://user:pw@db:3306/x", other: "redis://:pw@redis" })).toEqual({
    url: `mysql://user:${MASK}@db:3306/x`,
    other: `redis://:${MASK}@redis`,
  });
  expect(maskSecrets("https://example.com/a@b")).toBe("https://example.com/a@b");
});

test("a scalar under a secret key name is masked", () => {
  expect(maskSecrets("s3cret", "password")).toBe(MASK);
  expect(maskSecrets("", "password")).toBe("");
  expect(maskSecrets(10800, "password_timeout")).toBe(10800);
});

test("camelCase keys, webhooks and secrets inside strings are masked", () => {
  expect(
    maskSecrets({
      privateKey: "-----BEGIN",
      apiKey: "abc",
      webhook_url: "https://example.com/hook",
      slack: "https://hooks.slack.com/services/T000/B000/XXXX",
      sql: "update users set remember_token = 'abc' where id = 1",
      link: "https://app.test/reset?token=abc123&email=a@b.c",
      header: "Authorization: Bearer abcdefghijkl",
    })
  ).toEqual({
    privateKey: MASK,
    apiKey: MASK,
    webhook_url: MASK,
    slack: `https://hooks.slack.com/services/${MASK}`,
    sql: "update users set remember_token = 'abc' where id = 1",
    link: `https://app.test/reset?token=${MASK}&email=a@b.c`,
    header: `Authorization: Bearer ${MASK}`,
  });
});
