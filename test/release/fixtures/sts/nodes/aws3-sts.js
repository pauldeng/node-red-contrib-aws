const { registerService } = require("@pauldeng/node-red-contrib-aws");
const { STSClient, GetCallerIdentityCommand } = require("@aws-sdk/client-sts");

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-sts",
    client: STSClient,
    operations: { getCallerIdentity: { command: GetCallerIdentityCommand } },
  });
};
