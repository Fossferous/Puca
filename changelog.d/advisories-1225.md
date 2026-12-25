### Security

- **The server's email library and its JSON reader are updated.** lettre, which the server uses to
  send email where its operator set up SMTP (address verification and password resets), had five new
  published flaws, among them a line break in an SMTP command's argument that could smuggle in
  another command; it is now on 0.11.26. serde_json, which reads what clients send the server, could overflow its
  stack on a deeply nested value, and is now on 1.0.157 in the server and the desktop app. This comes
  with the server and app updates; nothing changes for anyone using Púca.
