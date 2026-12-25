# Posting roasts to X: setup for the owner

You do not need to be a developer. You need the site's X account, a payment card, your Lovable
project, and to be a moderator on the site. It takes about 20 minutes.

Checked against X's and Lovable's own help pages on 25 December 2026. What we could not confirm is at
the end.

## 1. Make an app on X

1. Go to <https://console.x.com> and sign in with the site's X account. Accept the developer
   agreement if it asks.
2. Choose **New App**. Give it a name, such as "Boomer Index", and say what it is for: "Posts from
   our own website to our own account, a few times a day."

If X shows you keys now (an API key, a bearer token), you do not need them.

## 2. Turn on user authentication

Open the app's settings and find its **user authentication** settings. Fill in:

| X asks for                   | Put this                          |
| ---------------------------- | --------------------------------- |
| App permissions              | **Read and write**                |
| Type of app                  | **Web App, Automated App or Bot** |
| Callback or redirect address | `https://boomerindex.com/mod`     |
| Website                      | `https://boomerindex.com`         |

The callback address must match exactly: `https`, no `www`, and no `/` at the end. Do not choose a
"native" or "single page" app, because those get no secret.

Save. X now shows a **Client ID** and a **Client Secret**. It shows the secret only once, so keep the
page open until step 3 is done.

## 3. Put the two values in Lovable

1. Open the project, then **More**, then **Secrets**, then **Add secret**.
2. Add these two, with exactly these names:

   | Name              | Value                    |
   | ----------------- | ------------------------ |
   | `X_CLIENT_ID`     | the Client ID from X     |
   | `X_CLIENT_SECRET` | the Client Secret from X |

3. **Publish the site again.** The live site only sees new secrets after that.

Never put these values in a chat, an email or the code.

## 4. Say that the account is automated

X asks for all three of these when an account posts by itself.

1. On X, signed in as the site's account: **Settings**, then **Your account**, then **Automation**.
2. Link the account of the person who runs it. The profile then shows an "Automated" label.
3. Say so in the bio. For example: "Automated posts from boomerindex.com. Run by (your name or
   company)."

## 5. Add credit and set a limit

X has no monthly plan. You buy credit first, in <https://console.x.com>.

- A post with a link costs **20 US cents**. Every post of ours has one link.
- 3 a day is about **$18 a month**. 12 a day, the most we allow, is about $72.
- Taking a post down costs about a cent.

Set a **spending limit** in the console. $25 a month is enough for 3 a day. When it is reached, X stops
our posts until the next billing period. Leave auto-recharge off if you want a hard stop.

## 6. Check the schedule

The site needs a job that runs **every 10 minutes**. It is part of the message in
`LOVABLE-REQUEST.md`. If you have sent that message to Lovable, it is done. To check, open **More**,
**Database**, **Manage**, **Jobs**, and look for the one that calls `/api/public/jobs/post-to-x`.

Running it that often does not mean posting that often. Each run checks whether a post is due.

## 7. Connect the account

1. In the same browser, sign in to X **as the site's account**, not your own.
2. Open <https://boomerindex.com/mod>, signed in as a moderator, and find "Going out on X".
3. Press **Connect X**. X asks if the app may post for you. Check that it shows the site's account,
   then say yes.
4. You come back to the page, and it says "Connected as @" with the account's name.

If that is the wrong name, press **Disconnect**, switch accounts on X and connect again.

You only do this once. If it ever says "X signed us out", press **Connect X again**.

After the first post, follow "See it on X" and look at it. Then tell whoever looks after the code the
name of the account, so the site can link to it. It goes in `X_HANDLE` in `src/lib/site.ts`.

## What gets posted

- Roasts that a moderator picked on `/mod`, word for word, cut at a word if they are too long.
- Once a day, and only if nothing was picked, the site's own line: "On the grill today: Oracle. We say
  4% cooked. What do you say?"
- Only between 13:00 and 03:00 UTC, which is daytime and evening in the US, evenly spread.
- Never an @, and never anyone's link except ours. A roast with either one can't be picked.
- If a roast is deleted or taken down on the site, its post is taken down from X on the next run.

## Change the pace

Add a secret called `X_POSTS_PER_DAY` with a whole number from 1 to 12, then publish again. Without it,
the pace is 3 a day. `0` is a pause: nothing goes out, but deleted roasts are still taken down from X.

## Stop it at once

Any one of these is enough. The first three do not need you to publish.

1. **On the site:** open `/mod` and press **Disconnect**.
2. **On X:** **Settings**, then **Connected apps**, and remove the app. Or go straight to
   <https://x.com/settings/connected_apps>.
3. **In Lovable:** **More**, **Database**, **Manage**, **Jobs**, open the X job, **Disable**.
4. **For a longer break:** set `X_POSTS_PER_DAY` to `0` and publish.

After 1, 2 or 3, posts are not taken down from X either. To remove one that is already up, delete it
on X yourself.

**If someone may have seen the Client Secret:** in <https://console.x.com>, make a new one and let the
old one end now. Put the new one in Lovable, publish, and press **Connect X again**.

## If something goes wrong

A post that did not go out is under "Did not work" on `/mod`, with the reason. If X clearly said no,
there is a **Try again** button. If X never answered there is none, because the post may be up already.

| It says                                      | Do this                                                            |
| -------------------------------------------- | ------------------------------------------------------------------ |
| X_CLIENT_ID and X_CLIENT_SECRET are missing  | Do step 3. Did you publish?                                        |
| X does not accept X_CLIENT_ID and the secret | Copy both again from X, then publish. It carries on by itself      |
| X signed us out                              | Press Connect X again                                              |
| That sign-in is too old, was used before     | Press Connect X once more, and finish within ten minutes           |
| X shows an error instead of asking for a yes | Check the callback address in step 2, letter for letter            |
| The X app may only read                      | Set Read and write in step 2, disconnect, connect again, try again |
| Out of credit or over its spending limit     | Add credit or raise the limit in the console, then try again       |
| X never answered                             | Look at the account on X. The post may be there already            |
| X did not allow this post                    | Look for an email or a notice from X about the account             |

## What we could not confirm

- We have not connected a real account or posted anything to X. All of this was tested against a
  pretend X that we built from X's help pages.
- The exact names and places of buttons inside X's console. We could read X's help pages, not the
  console itself. For new apps it may not show "App permissions" at all. Then just skip that line: we
  ask for the right to post when you press Connect X.
- X's own help article about the "Automated" label was blocked to us. Step 4 comes from X's developer
  pages, which describe the same label.
- Which of X's prices applies to taking a post down. The likely ones are half a cent and one cent.
- X's prices can change. The console always shows today's.

Where this comes from:
[apps](https://docs.x.com/fundamentals/developer-apps),
[signing in](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token),
[what an app may ask for](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code),
[prices and limits](https://docs.x.com/x-api/getting-started/pricing),
[rules for automated accounts](https://docs.x.com/developer-guidelines),
[Lovable secrets](https://docs.lovable.dev/features/secrets),
[Lovable jobs](https://docs.lovable.dev/features/jobs).
