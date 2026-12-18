const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const http = require('node:http');
(async () => {
    let captured, status = 200, requests = 0, payload;
    const server = http.createServer(async (req, res) => {
        requests++;
        let raw = ''; for await (const part of req) raw += part;
        captured = { path: req.url, auth: req.headers.authorization, body: JSON.parse(raw) };
        res.writeHead(status, {'Content-Type':'application/json'});
        res.end(payload === undefined ? JSON.stringify({code:status}) : payload);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const settings = {smtp_provider:'api',smtp_api_url:`http://127.0.0.1:${server.address().port}`,smtp_api_token:'isolated-test-secret'};
    const filename = require.resolve('../src/models/mailer');
    const mod = new Module(filename, module); mod.filename = filename; mod.paths = module.paths;
    const original = mod.require.bind(mod);
    mod.require = name => name === './db' ? { settingsStmts: {get:key=>settings[key],set:(key,value)=>settings[key]=value} } : original(name);
    mod._compile(fs.readFileSync(filename,'utf8'), filename);
    const mail = mod.exports;
    try {
        const savedKey = settings.smtp_api_token;
        delete settings.smtp_api_token;
        const previousEnv = process.env.MAIL_API_TOKEN;
        process.env.MAIL_API_TOKEN = 'must-not-be-used';
        try {
            assert.equal(mail.getSmtpConfig().hasApiToken, false);
            await assert.rejects(mail.sendVerification({to:'player@example.com',code:'123456',username:'player'}), /后台.*API Key/);
            await assert.rejects(mail.sendMail({to:'player@example.com',subject:'测试',text:'正文'}), /后台.*API Key/);
            assert.equal(requests, 0);
            settings.smtp_api_token = '   ';
            await assert.rejects(mail.sendVerification({to:'player@example.com',code:'123456',username:'player'}), /后台.*API Key/);
            assert.equal(requests, 0);
        } finally {
            if (previousEnv === undefined) delete process.env.MAIL_API_TOKEN;
            else process.env.MAIL_API_TOKEN = previousEnv;
        }
        mail.saveSmtpConfig({smtp_api_token:savedKey});
        const savedUrl = settings.smtp_api_url;
        delete settings.smtp_api_url;
        const previousUrlEnv = process.env.MAIL_API_URL;
        process.env.MAIL_API_URL = savedUrl;
        try {
            assert.equal(mail.getSmtpConfig().apiUrl, '');
            await assert.rejects(mail.sendVerification({to:'player@example.com',code:'123456',username:'player'}), /后台.*服务地址/);
            await assert.rejects(mail.sendMail({to:'player@example.com',subject:'测试',text:'正文'}), /后台.*服务地址/);
            assert.equal(requests, 0);
        } finally {
            if (previousUrlEnv === undefined) delete process.env.MAIL_API_URL;
            else process.env.MAIL_API_URL = previousUrlEnv;
        }
        mail.saveSmtpConfig({smtp_api_url:savedUrl});
        await mail.sendVerification({to:'player@example.com',code:'123456',username:'<玩家>'});
        assert.equal(captured.path,'/api/v1/mail/send/template/verification_code');
        assert.equal(captured.auth,'Bearer isolated-test-secret');
        assert.deepEqual(captured.body.data,{account:'<玩家>',code:'123456',minute:'10'});
        assert.equal(captured.body.to,'player@example.com');
        assert.equal(captured.body.name,'GoldenCarrotMC Verification');
        assert.equal(captured.body.from,'noreply@acmcdev.top');
        assert.equal(mail.getSmtpConfig().apiToken,'');
        assert.equal(mail.getSmtpConfig().hasApiToken,true);
        mail.saveSmtpConfig({smtp_api_token:''});
        assert.equal(settings.smtp_api_token,'isolated-test-secret');
        payload = JSON.stringify({code:'200',msg:'邮件提交发送成功'});
        await mail.sendVerification({to:'player@example.com',code:'123456',username:'player'});
        payload = '<html>upstream interrupted</html>';
        await assert.rejects(mail.sendVerification({to:'player@example.com',code:'123456',username:'player'}), err => err.deliveryUnknown === true);
        payload = undefined;
        const realFetch = global.fetch;
        const realTimeout = AbortSignal.timeout;
        try {
            let timeout;
            AbortSignal.timeout = milliseconds => { timeout = milliseconds; return realTimeout(milliseconds); };
            global.fetch = async () => { throw Object.assign(new Error('timeout'), {name:'TimeoutError'}); };
            const count = requests;
            await assert.rejects(mail.sendVerification({to:'player@example.com',code:'123456',username:'player'}), err => err.deliveryUnknown === true && /勿立即重复/.test(err.message));
            assert.equal(timeout,65000);
            assert.equal(requests,count);
        } finally { global.fetch = realFetch; AbortSignal.timeout = realTimeout; }
        status=403;
        await assert.rejects(mail.sendVerification({to:'player@example.com',code:'123456',username:'player'}), /Token/);
        status=429;
        await assert.rejects(mail.sendVerification({to:'player@example.com',code:'123456',username:'player'}), /请求过多/);
        status=200;
        await mail.sendMail({to:'player@example.com',subject:'测试',text:'正文'});
        assert.equal(captured.path,'/api/v1/mail/send');
        assert.equal(captured.body.type,'text');
        console.log('PASS Mail Studio template, authorization, secret masking, empty-token preservation and upstream errors');
    } finally { await new Promise(resolve=>server.close(resolve)); }
})().catch(err=>{console.error(err);process.exitCode=1;});
