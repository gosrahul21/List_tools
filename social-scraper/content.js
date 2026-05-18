const MAX_SCROLLS = 20;

// Listen for messages from background
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'EXTRACT_POSTS') {
        const keyword = message.keyword.toLowerCase();
        console.log(`Starting to scrape posts matching: ${keyword}`);
        
        let allScrapedPosts = [];
        let seenIdentifiers = new Set();

        // Auto-scroll, extracting posts at each step to handle virtual scrolling
        autoScroll(MAX_SCROLLS, () => {
            const posts = scrapeFeedForKeyword(keyword);
            posts.forEach(post => {
                const identifier = post.postLink || post.details; // Use link or text as unique ID
                if (!seenIdentifiers.has(identifier)) {
                    seenIdentifiers.add(identifier);
                    allScrapedPosts.push(post);
                }
            });
        }).then(() => {
            chrome.runtime.sendMessage({
                action: 'POSTS_EXTRACTED',
                data: allScrapedPosts
            });
        });
    }
});

async function autoScroll(maxScrolls = MAX_SCROLLS, onScrollCallback) {
    console.log(`Starting to auto-scroll ${maxScrolls} times...`);
    // Extract initial visible posts before scrolling starts
    if (onScrollCallback) onScrollCallback();
    
    for (let i = 0; i < maxScrolls; i++) {
        // Scroll to the bottom of the page
        window.scrollTo(0, document.body.scrollHeight);
        // Wait 1 second for new content to load
        await new Promise(resolve => setTimeout(resolve, 1000));
        console.log(`Scrolled ${i + 1}/${maxScrolls} times`);
        
        if (onScrollCallback) onScrollCallback();
    }
    console.log("Finished auto-scrolling.");
}

function scrapeFeedForKeyword(keyword) {
    const results = [];
    const hostname = window.location.hostname;
    
    let postsNodes = [];
    
    if (hostname.includes('linkedin.com')) {
        const linkedinSelectors = [
            'div.feed-shared-update-v2', 'div.update-outlet', '.update-outlet',
            '.search-marvel-srp__entity-block', '.reusable-search__result-container', 'article'
        ];
        for (const selector of linkedinSelectors) {
            const nodes = document.querySelectorAll(selector);
            if (nodes.length > 0) {
                postsNodes = Array.from(nodes);
                break;
            }
        }
        
        // Fallback for new obfuscated LinkedIn search UI
        if (postsNodes.length === 0) {
            const textBoxes = document.querySelectorAll('[data-testid="expandable-text-box"]');
            if (textBoxes.length > 0) {
                // Find nearest generic container component
                let nodes = Array.from(textBoxes).map(tb => tb.closest('div[componentkey]') || tb.parentElement.parentElement.parentElement);
                postsNodes = [...new Set(nodes.filter(Boolean))];
            }
        }
    } else if (hostname.includes('reddit.com')) {
        const redditSelectors = ['shreddit-post', 'div[data-testid="post-container"]'];
        for (const selector of redditSelectors) {
            postsNodes = document.querySelectorAll(selector);
            if (postsNodes.length > 0) break;
        }
    } else if (hostname.includes('twitter.com') || hostname.includes('x.com')) {
        const twitterSelectors = ['article[data-testid="tweet"]'];
        for (const selector of twitterSelectors) {
            postsNodes = document.querySelectorAll(selector);
            if (postsNodes.length > 0) break;
        }
    } else {
        const possiblePostSelectors = ['article', '.post', '.feed-item', '[data-testid="tweet"]'];
        for (const selector of possiblePostSelectors) {
            postsNodes = document.querySelectorAll(selector);
            if (postsNodes.length > 0) break;
        }
    }
    
    if (postsNodes.length === 0) {
        console.warn("No specific post containers found. Falling back to paragraph tags.");
        postsNodes = document.querySelectorAll('p');
    }

    postsNodes.forEach(postNode => {
        const textContent = postNode.innerText || postNode.textContent || '';
        
        if (textContent.toLowerCase().includes(keyword)) {
            let userLink = '';
            let username = 'Unknown User';
            let postLink = '';

            if (hostname.includes('linkedin.com')) {
                // Get the profile link that contains actual text for username, or fallback to any profile link
                const profileLinks = Array.from(postNode.querySelectorAll('a[href*="/in/"], a[href*="/company/"]'));
                const profileLinkEl = profileLinks.find(a => a.innerText.trim().length > 0) || profileLinks[0];
                
                if (profileLinkEl) {
                    userLink = profileLinkEl.href;
                    // Try specific actor name classes first, or aria-labels
                    const nameEl = postNode.querySelector('.update-components-actor__name') || 
                                   postNode.querySelector('.feed-shared-actor__name') || 
                                   postNode.querySelector('span.hoverable-link-text');
                    
                    if (nameEl) {
                        let rawName = nameEl.innerText || '';
                        rawName = rawName.split('•')[0].split('\n')[0].trim();
                        username = rawName || username;
                    } else {
                        // Check for aria-label (like "Nevo David Premium Profile 2nd")
                        const ariaEl = postNode.querySelector('[aria-label*="Profile"]');
                        if (ariaEl) {
                            username = ariaEl.getAttribute('aria-label').split('Premium')[0].trim();
                        } else {
                            let rawName = profileLinkEl.innerText || '';
                            rawName = rawName.split('•')[0].split('\n')[0].trim();
                            username = rawName || username;
                        }
                    }
                }

                // Post Link extraction
                let urn = postNode.getAttribute('data-urn');
                if (!urn) {
                    const urnEl = postNode.querySelector('[data-urn]');
                    if (urnEl) urn = urnEl.getAttribute('data-urn');
                }
                if (urn) {
                    postLink = `https://www.linkedin.com/feed/update/${urn}`;
                } else {
                    // Look for pulse articles or explicit post links in the post
                    const articleLink = postNode.querySelector('a[href*="/pulse/"]') || postNode.querySelector('a[href*="/posts/"]') || postNode.querySelector('a[href*="/activity/"]');
                    if (articleLink) {
                        postLink = articleLink.href;
                    } else {
                        const timeEl = postNode.querySelector('time') || postNode.querySelector('.app-aware-link');
                        if (timeEl) {
                            const timeLink = timeEl.closest('a') || timeEl;
                            if (timeLink && timeLink.href) postLink = timeLink.href;
                        }
                    }
                }
            } else if (hostname.includes('reddit.com')) {
                // Reddit Extraction
                const authorAttr = postNode.getAttribute('author');
                if (authorAttr) {
                    username = authorAttr;
                    userLink = `https://www.reddit.com/user/${authorAttr}`;
                } else {
                    const authorEl = postNode.querySelector('a[href*="/user/"]');
                    if (authorEl) {
                        userLink = authorEl.href;
                        username = authorEl.innerText.trim() || username;
                    }
                }

                const permalinkAttr = postNode.getAttribute('permalink');
                if (permalinkAttr) {
                    postLink = `https://www.reddit.com${permalinkAttr}`;
                } else {
                    const titleEl = postNode.querySelector('a[slot="full-post-link"]') || postNode.querySelector('a[data-testid="post-title"]');
                    if (titleEl) postLink = titleEl.href;
                }
            } else if (hostname.includes('twitter.com') || hostname.includes('x.com')) {
                // Twitter / X Extraction
                const links = Array.from(postNode.querySelectorAll('a[role="link"]'));
                // Text might be "Name\n@handle", so we check includes('@')
                const handleEl = links.find(a => a.innerText && a.innerText.includes('@'));
                if (handleEl) {
                    userLink = handleEl.href;
                    const parts = handleEl.innerText.split('\n');
                    const handle = parts.find(p => p.startsWith('@'));
                    username = handle || parts[0];
                } else {
                    // Fallback to the first profile link if handle wasn't found
                    const fallbackEl = postNode.querySelector('div[data-testid="User-Name"] a[role="link"]') || postNode.querySelector('a[href^="/"]');
                    if (fallbackEl) {
                        userLink = fallbackEl.href;
                        username = fallbackEl.innerText.trim() || fallbackEl.getAttribute('href').replace('/', '@') || 'Unknown Twitter User';
                    }
                }

                // Post Link Extraction
                const postLinkEl = postNode.querySelector('a[href*="/status/"]');
                if (postLinkEl) {
                    postLink = postLinkEl.href;
                } else {
                    const timeEl = postNode.querySelector('time');
                    if (timeEl) {
                        const timeLink = timeEl.closest('a');
                        if (timeLink) postLink = timeLink.href;
                    }
                }
            } else {
                // Generic Extraction Fallback
                const links = postNode.querySelectorAll('a');
                if (links.length > 0) {
                    const userLinkEl = Array.from(links).find(a => 
                        a.href.includes(window.location.hostname) && 
                        (a.innerText.includes('@') || a.querySelector('strong'))
                    ) || links[0];
                    userLink = userLinkEl.href;
                    username = userLinkEl.innerText.trim() || username;
                }
                
                const timeEl = postNode.querySelector('time');
                if (timeEl) {
                    const timeLink = timeEl.closest('a');
                    if (timeLink) postLink = timeLink.href;
                }
                if (!postLink && links.length > 1) postLink = links[links.length - 1].href;
            }

            if (!userLink) {
                const links = postNode.querySelectorAll('a');
                if (links.length > 0) {
                    userLink = links[0].href;
                    username = links[0].innerText.trim() || username;
                }
            }

            results.push({
                id: Math.random().toString(36).substring(2, 9),
                username: username,
                userLink: userLink,
                postLink: postLink || 'N/A',
                details: textContent,
                timestamp: Date.now()
            });
        }
    });
    
    return results;
}
