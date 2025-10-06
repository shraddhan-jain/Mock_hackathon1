/**
 * Enhanced API Test Script
 * Tests all APIs including Reddit OAuth
 */

const axios = require('axios');
require('dotenv').config();

const GOOGLE_KEY = process.env.GOOGLE_FACT_CHECK_KEY;
const NEWS_KEY = process.env.NEWS_API_KEY;
const REDDIT_CLIENT_ID = process.env.REDDIT_CLIENT_ID;
const REDDIT_CLIENT_SECRET = process.env.REDDIT_CLIENT_SECRET;

console.log('\n🧪 Testing All APIs...\n');

async function testGoogleFactCheck() {
    console.log('1️⃣  Testing Google Fact Check API...');
    
    if (!GOOGLE_KEY || GOOGLE_KEY === 'your_google_fact_check_api_key_here') {
        console.log('   ⚠️  Google Fact Check API: NOT CONFIGURED');
        console.log('   💡 Get key: https://developers.google.com/fact-check/tools/api');
        return false;
    }

    try {
        const response = await axios.get(
            'https://factchecktools.googleapis.com/v1alpha1/claims:search',
            {
                params: {
                    query: 'covid vaccine',
                    key: GOOGLE_KEY,
                    languageCode: 'en'
                },
                timeout: 10000
            }
        );

        console.log('   ✅ Google Fact Check API: WORKING');
        console.log(`   Found ${response.data.claims?.length || 0} fact-checks`);
        if (response.data.claims && response.data.claims.length > 0) {
            console.log(`   Example: "${response.data.claims[0].text.substring(0, 100)}..."`);
        }
        return true;
    } catch (error) {
        console.log('   ❌ Google Fact Check API: FAILED');
        console.log(`   Error: ${error.message}`);
        if (error.response) {
            console.log(`   Status: ${error.response.status}`);
            console.log(`   Message: ${error.response.data.error?.message}`);
        }
        return false;
    }
}

async function testNewsAPI() {
    console.log('\n2️⃣  Testing NewsAPI...');
    
    if (!NEWS_KEY || NEWS_KEY === 'your_newsapi_key_here') {
        console.log('   ⚠️  NewsAPI: NOT CONFIGURED');
        console.log('   💡 Get key: https://newsapi.org/register');
        return false;
    }

    try {
        const response = await axios.get(
            'https://newsapi.org/v2/everything',
            {
                params: {
                    q: 'technology',
                    apiKey: NEWS_KEY,
                    pageSize: 3,
                    sortBy: 'publishedAt'
                },
                timeout: 10000
            }
        );

        console.log('   ✅ NewsAPI: WORKING');
        console.log(`   Found ${response.data.articles?.length || 0} articles`);
        if (response.data.articles && response.data.articles.length > 0) {
            console.log(`   Example: "${response.data.articles[0].title}"`);
            console.log(`   Source: ${response.data.articles[0].source.name}`);
        }
        return true;
    } catch (error) {
        console.log('   ❌ NewsAPI: FAILED');
        console.log(`   Error: ${error.message}`);
        if (error.response) {
            console.log(`   Status: ${error.response.status}`);
            console.log(`   Message: ${error.response.data.message}`);
        }
        return false;
    }
}

async function testRedditAPI() {
    console.log('\n3️⃣  Testing Reddit API...');
    
    if (!REDDIT_CLIENT_ID || REDDIT_CLIENT_ID === 'your_reddit_client_id_here') {
        console.log('   ⚠️  Reddit API: NOT CONFIGURED (will use public endpoint)');
        console.log('   💡 Get keys: https://www.reddit.com/prefs/apps');
        return 'public';
    }

    try {
        // Get access token
        const authResponse = await axios.post(
            'https://www.reddit.com/api/v1/access_token',
            'grant_type=client_credentials',
            {
                auth: {
                    username: REDDIT_CLIENT_ID,
                    password: REDDIT_CLIENT_SECRET
                },
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    'User-Agent': 'APITest/1.0'
                },
                timeout: 5000
            }
        );

        const accessToken = authResponse.data.access_token;

        // Test search
        const searchResponse = await axios.get(
            'https://oauth.reddit.com/search?q=technology&limit=3',
            {
                headers: {
                    'Authorization': `Bearer ${accessToken}`,
                    'User-Agent': 'APITest/1.0'
                },
                timeout: 5000
            }
        );

        console.log('   ✅ Reddit OAuth API: WORKING');
        console.log(`   Found ${searchResponse.data.data.children.length} posts`);
        console.log(`   Example: "${searchResponse.data.data.children[0].data.title.substring(0, 60)}..."`);
        return 'oauth';
    } catch (error) {
        console.log('   ❌ Reddit OAuth API: FAILED');
        console.log(`   Error: ${error.message}`);
        console.log('   🔄 Falling back to public Reddit API...');
        return 'public';
    }
}

async function testRedditPublic() {
    console.log('\n4️⃣  Testing Reddit Public API...');
    
    try {
        const response = await axios.get(
            'https://www.reddit.com/search.json?q=technology&limit=3',
            {
                headers: { 
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                },
                timeout: 5000
            }
        );

        if (response.data?.data?.children) {
            console.log('   ✅ Reddit Public API: WORKING');
            console.log(`   Found ${response.data.data.children.length} posts`);
            console.log(`   Example: "${response.data.data.children[0].data.title.substring(0, 60)}..."`);
            return true;
        } else {
            console.log('   ⚠️  Reddit Public API: LIMITED');
            return false;
        }
    } catch (error) {
        console.log('   ❌ Reddit Public API: FAILED');
        console.log(`   Error: ${error.message}`);
        return false;
    }
}

async function runAllTests() {
    const results = {
        google: await testGoogleFactCheck(),
        news: await testNewsAPI(),
        reddit: await testRedditAPI(),
        redditPublic: false
    };

    if (results.reddit === 'public') {
        results.redditPublic = await testRedditPublic();
    }

    console.log('\n' + '='.repeat(60));
    console.log('📊 FINAL API STATUS');
    console.log('='.repeat(60));
    
    console.log(`Google Fact Check: ${results.google ? '✅ CONFIGURED' : '❌ MISSING'}`);
    console.log(`NewsAPI:           ${results.news ? '✅ CONFIGURED' : '❌ MISSING'}`);
    
    if (results.reddit === 'oauth') {
        console.log(`Reddit API:        ✅ OAUTH CONFIGURED`);
    } else if (results.redditPublic) {
        console.log(`Reddit API:        ⚠️  PUBLIC (limited)`);
    } else {
        console.log(`Reddit API:        ❌ UNAVAILABLE`);
    }
    
    console.log('\n' + '='.repeat(60));
    
    const configuredAPIs = [results.google, results.news].filter(Boolean).length;
    
    if (configuredAPIs === 2) {
        console.log('🎉 ALL APIS CONFIGURED! Maximum accuracy achieved.');
    } else if (configuredAPIs === 1) {
        console.log('✅ Partial API configuration. Accuracy will be limited.');
    } else {
        console.log('⚠️  No APIs configured. Basic analysis only.');
    }
    
    console.log('💡 Configure missing APIs in .env file for better results.');
    console.log('='.repeat(60) + '\n');
}

runAllTests().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});