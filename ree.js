import Parser from 'rss-parser';

const parser = new Parser();

async function fetchData() {
    const feed = await parser.parseURL('https://data.moa.gov.tw/open_search.aspx?id=056');

    console.log(feed.title);

    feed.items.forEach(item => {
        console.log(`${item.title}:${item.link}:${item.content}`);
    });
}

fetchData();