/**
 * Checks every IAM policy of both templates with IAM Access Analyzer: `npm run aws:validate-policies`.
 *
 * It only reads, but it needs an AWS session. The account ID in the policies is a placeholder. Exits with 1
 * if a policy has an error or a security warning.
 */
import { AccessAnalyzerClient, paginateValidatePolicy } from '@aws-sdk/client-accessanalyzer';
import { policiesOf, readTemplate, REGION } from './lib/template.js';

/**
 * Findings that are wrong, by policy and text. API Gateway asks for this action when CloudFormation creates a
 * stage with tags (seen on 2026-12-19: "not authorized to perform: apigateway:TagResource"), but the analyzer
 * does not know it.
 */
const KNOWN = [{ policy: 'DeployServicesPolicy', details: 'The action apigateway:TagResource does not exist.' }];

const client = new AccessAnalyzerClient({ region: REGION });
let problems = 0;
for (const file of ['bootstrap/deployer.yaml', 'template.yaml']) {
  console.log(file);
  for (const { name, type, document } of policiesOf(readTemplate(new URL(`../${file}`, import.meta.url)))) {
    const policyDocument = JSON.stringify(document);
    const input = { policyType: type, policyDocument, ...(type === 'RESOURCE_POLICY' ? { validatePolicyResourceType: 'AWS::IAM::AssumeRolePolicyDocument' } : {}) };
    const findings = [];
    for await (const page of paginateValidatePolicy({ client }, input)) findings.push(...page.findings);
    // Managed policies may have 6144 characters.
    const tooLong = policyDocument.length > 6144;
    const isKnown = (f) => KNOWN.some(({ policy, details }) => policy === name && details === f.findingDetails);
    const bad = findings.filter((f) => ['ERROR', 'SECURITY_WARNING'].includes(f.findingType) && !isKnown(f));
    problems += bad.length + (tooLong ? 1 : 0);
    console.log(`  ${bad.length || tooLong ? 'FAIL' : 'ok  '}  ${name} (${policyDocument.length} characters${tooLong ? ', too long' : ''})`);
    for (const f of findings) console.log(`        ${isKnown(f) ? 'known, see the script: ' : ''}${f.findingType} ${f.issueCode}: ${f.findingDetails}`);
  }
}
console.log(problems === 0 ? '\nNo errors or security warnings.' : `\n${problems} problems.`);
process.exitCode = problems === 0 ? 0 : 1;
